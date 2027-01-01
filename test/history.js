// eslint-disable-next-line node/no-unpublished-require
const expect = require('chai').expect;
const knexFactory = require('knex');

const {
  getHistoryByWorkId,
  getHistoryGroupByWorkId
} = require('../database/db');

describe('history queries', function () {
  let knex;

  before(async function () {
    knex = knexFactory({
      client: 'sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true
    });

    await knex.schema
      .createTable('t_work', table => {
        table.increments('id').primary();
        table.boolean('nsfw').notNullable();
      })
      .createTable('t_history', table => {
        table.integer('work_id').notNullable();
        table.string('user_name').notNullable();
        table.integer('file_index').notNullable();
        table.string('file_name');
        table.integer('play_time');
        table.integer('total_time');
        table.timestamp('updated_at').notNullable();
        table.primary(['work_id', 'user_name']);
      });

    await knex('t_work').insert([
      { id: 1, nsfw: false },
      { id: 2, nsfw: true }
    ]);
    const track = { user_name: 'alice', file_index: 0, file_name: 'track.mp3', play_time: 10, total_time: 100 };
    await knex('t_history').insert([
      { ...track, work_id: 1, updated_at: '2026-10-30' },
      { ...track, work_id: 2, file_index: 1, updated_at: '2026-10-31' },
      { ...track, work_id: 1, user_name: 'bob', updated_at: '2026-11-01' }
    ]);
  });

  after(() => knex.destroy());

  it('orders user history by recency and reads current age ratings on resume', async function () {
    const history = await getHistoryGroupByWorkId('alice', 20, knex);
    expect(history.map(row => [row.work_id, row.nsfw])).to.deep.equal([[2, 1], [1, 0]]);
    await knex('t_work').where('id', 1).update({ nsfw: true });
    expect(await getHistoryByWorkId('alice', 1, 0, knex)).to.include({ work_id: 1, nsfw: 1 });
    expect(await getHistoryByWorkId('alice', 2, 0, knex)).to.equal(undefined);
  });
});
