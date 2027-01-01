// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const createMetadataDb = require('./helpers/metadata-db');

const { insertWorkMetadata } = require('../database/db');

describe('voice actor integer IDs', function () {
  let knex;

  beforeEach(async function () {
    knex = await createMetadataDb();
  });

  afterEach(async function () {
    await knex.destroy();
  });

  const metadata = (id, vas, tags = []) => ({
    id,
    rootFolderId: 1,
    dir: `RJ${String(id).padStart(6, '0')}`,
    title: `Work ${id}`,
    circle: { id: 1, name: 'Test circle' },
    nsfw: false,
    subtitle: false,
    release: '2026-11-28',
    tags,
    vas
  });

  it('assigns and reuses short integer IDs by exact voice actor name', async function () {
    await insertWorkMetadata(metadata(100, [{ name: 'Alice' }, { name: 'Alice' }]), knex);
    await insertWorkMetadata(metadata(101, [{ name: 'Alice' }, { name: 'Bob' }]), knex);

    const voiceActors = await knex('t_va').select('id', 'name').orderBy('id');
    expect(voiceActors).to.deep.equal([
      { id: 1, name: 'Alice' },
      { id: 2, name: 'Bob' }
    ]);

    const relations = await knex('r_va_work')
      .select('va_id', 'work_id')
      .orderBy(['work_id', 'va_id']);
    expect(relations).to.deep.equal([
      { va_id: 1, work_id: 100 },
      { va_id: 1, work_id: 101 },
      { va_id: 2, work_id: 101 }
    ]);

    const works = await knex('t_work').select('update_time');
    works.forEach(work => expect(work.update_time).to.match(/^\d{4}-\d{2}-\d{2} /));
  });

  it('creates missing tag ids with their scraped names', async function () {
    await insertWorkMetadata(metadata(102, [], [
      { id: 77, name: '日语标签' },
      { id: 78, name: '另一个日语标签' }
    ]), knex);

    expect(await knex('r_tag_work').where('work_id', 102).orderBy('tag_id').pluck('tag_id'))
      .to.deep.equal([77, 78]);
    expect(await knex('t_tag')
      .whereIn('id', [77, 78])
      .orderBy('id')
      .select('id', 'name'))
      .to.deep.equal([
        { id: 77, name: '日语标签' },
        { id: 78, name: '另一个日语标签' }
      ]);
  });
});
