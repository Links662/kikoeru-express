// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const createMetadataDb = require('./helpers/metadata-db');

const {
  applyWorkMetadataUpdate,
  deferWorkRefresh
} = require('../database/db');

describe('work metadata updates', function () {
  let knex;

  beforeEach(async function () {
    knex = await createMetadataDb();

    await knex('t_circle').insert([
      { id: 1, name: 'Old circle' },
      { id: 2, name: 'Another circle' }
    ]);
    await knex('t_work').insert({
      id: 100,
      root_folder_id: 1,
      dir: 'RJ000000',
      title: 'Old title',
      circle_id: 1,
      nsfw: false,
      release: '2020-01-01',
      dl_count: 1
    });
    await knex('t_tag').insert([
      { id: 1, name: 'Stale tag' },
      { id: 2, name: 'Old tag name' }
    ]);
    await knex('r_tag_work').insert([
      { tag_id: 1, work_id: 100 },
      { tag_id: 2, work_id: 100 }
    ]);
    await knex('t_va').insert({ id: 1, name: 'Old VA' });
    await knex('r_va_work').insert({ va_id: 1, work_id: 100 });
  });

  afterEach(async function () {
    await knex.destroy();
  });

  const metadata = overrides => ({
    id: 100,
    title: 'New title',
    nsfw: true,
    release: '2026-10-18',
    circle: { id: 3, name: 'New circle' },
    tags: [],
    vas: [],
    ...overrides
  });

  it('refreshes metadata and relations without overwriting existing tag names', async function () {
    await applyWorkMetadataUpdate(knex, metadata({
      dl_count: 42,
      price: 550,
      review_count: 7,
      rate_count: 8,
      rate_average_2dp: 4.5,
      rate_count_detail: [{ review_point: 5, count: 8, ratio: 100 }],
      rank: [{ term: 'day', category: 'all', rank: 3, rank_date: '2026-10-18' }],
      tags: [
        { id: 2, name: 'Fresh tag name' },
        { id: 4, name: 'New tag' }
      ],
      vas: [{ name: 'New VA' }]
    }), { updateTime: '2026-11-28 08:30:00' });

    const work = await knex('t_work').where('id', 100).first();
    expect(work).to.include({
      title: 'New title',
      circle_id: 3,
      nsfw: 1,
      release: '2026-10-18',
      dl_count: 42,
      price: 550,
      review_count: 7,
      rate_count: 8,
      update_time: '2026-11-28 08:30:00'
    });
    expect(work.rate_average_2dp).to.equal(4.5);
    expect(JSON.parse(work.rate_count_detail)).to.deep.equal([
      { review_point: 5, count: 8, ratio: 100 }
    ]);
    expect(JSON.parse(work.rank)).to.deep.equal([
      { term: 'day', category: 'all', rank: 3, rank_date: '2026-10-18' }
    ]);

    const circle = await knex('t_circle').where('id', 3).first();
    expect(circle.name).to.equal('New circle');

    const tagIds = await knex('r_tag_work')
      .where('work_id', 100)
      .orderBy('tag_id')
      .pluck('tag_id');
    expect(tagIds).to.deep.equal([2, 4]);
    expect((await knex('t_tag').where('id', 2).first()).name).to.equal('Old tag name');
    expect((await knex('t_tag').where('id', 4).first()).name).to.equal('New tag');

    const newVa = await knex('t_va').where('name', 'New VA').first();
    expect(newVa.id).to.be.a('number');
    const vaIds = await knex('r_va_work').where('work_id', 100).pluck('va_id');
    expect(vaIds).to.deep.equal([newVa.id]);
  });

  it('renames an existing circle and reuses exact VA names', async function () {
    await applyWorkMetadataUpdate(knex, metadata({
      circle: { id: 1, name: 'Renamed circle' },
      vas: [{ name: 'Old VA' }]
    }));
    expect((await knex('t_work').where('id', 100).first()).circle_id).to.equal(1);
    expect((await knex('t_circle').where('id', 1).first()).name).to.equal('Renamed circle');
    expect(await knex('r_va_work').where('work_id', 100).pluck('va_id')).to.deep.equal([1]);
    expect(await knex('t_va').pluck('id')).to.deep.equal([1]);
  });

  it('defers refresh without modifying metadata', async function () {
    await deferWorkRefresh(
      100,
      '2099-01-01 00:00:00',
      knex
    );

    const work = await knex('t_work').where('id', 100).first();
    expect(work).to.include({
      title: 'Old title',
      circle_id: 1,
      nsfw: 0,
      release: '2020-01-01',
      update_time: '2099-01-01 00:00:00'
    });
    expect(await knex('r_tag_work').where('work_id', 100).pluck('tag_id'))
      .to.deep.equal([1, 2]);
    expect(await knex('r_va_work').where('work_id', 100).pluck('va_id'))
      .to.deep.equal([1]);
  });
});
