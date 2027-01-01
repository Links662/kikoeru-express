// eslint-disable-next-line node/no-unpublished-require
const expect = require('chai').expect;
const knexFactory = require('knex');

const { getLabelsPage } = require('../database/db');

describe('label list pagination', function () {
  let knex;

  beforeEach(async function () {
    knex = knexFactory({
      client: 'sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true
    });

    await knex.schema
      .createTable('t_work', table => {
        table.increments('id').primary();
        table.integer('circle_id');
      })
      .createTable('t_circle', table => {
        table.increments('id').primary();
        table.string('name');
      })
      .createTable('t_tag', table => {
        table.increments('id').primary();
        table.string('name');
      })
      .createTable('t_va', table => {
        table.increments('id').primary();
        table.string('name');
      })
      .createTable('r_tag_work', table => {
        table.integer('tag_id');
        table.integer('work_id');
      })
      .createTable('r_va_work', table => {
        table.integer('va_id');
        table.integer('work_id');
      })
      .createTable('t_favourite', table => {
        table.string('user_name');
        table.string('field');
        table.string('item_id');
      });

    await knex('t_circle').insert([
      { id: 1, name: 'Alpha' },
      { id: 2, name: 'Beta' },
      { id: 3, name: 'Gamma' }
    ]);
    await knex('t_tag').insert([
      { id: 1, name: '动作' },
      { id: 2, name: '睡眠' }
    ]);
    await knex('t_va').insert([
      { id: 1, name: 'Alice' },
      { id: 2, name: 'Bob' }
    ]);
    await knex('t_work').insert([
      { id: 1, circle_id: 1 },
      { id: 2, circle_id: 2 },
      { id: 3, circle_id: 3 },
      { id: 4, circle_id: 1 }
    ]);
    await knex('r_tag_work').insert([
      { tag_id: 1, work_id: 1 },
      { tag_id: 2, work_id: 2 }
    ]);
    await knex('r_va_work').insert([
      { va_id: 1, work_id: 1 },
      { va_id: 2, work_id: 2 }
    ]);
    await knex('t_favourite').insert({
      user_name: 'alice',
      field: 'circle',
      item_id: '2'
    });
  });

  afterEach(async function () {
    await knex.destroy();
  });

  const page = options => getLabelsPage({
    database: knex, username: 'alice', field: 'circle', sortBy: 'favourite',
    sort: 'desc', page: 1, pageSize: 2, ...options
  });

  it('paginates circles with favourites first', async function () {
    const first = await page();
    expect(first).to.include({ totalCount: 3, currentPage: 1 });
    expect(first.items.map(({ name, favourite, count }) => [name, favourite, count]))
      .to.deep.equal([['Beta', 1, 1], ['Alpha', 0, 2]]);
    const second = await page({ page: 2 });
    expect(second.items.map(item => item.name)).to.deep.equal(['Gamma']);
  });

  it('sorts by work count on the server', async function () {
    const result = await page({ sortBy: 'count', pageSize: 10 });
    expect(result.items.map(({ name, count }) => [name, count]))
      .to.deep.equal([['Alpha', 2], ['Beta', 1], ['Gamma', 1]]);
  });

  it('searches current tag and VA names', async function () {
    await knex('t_tag').where('id', 1).update({ name: '動作' });
    for (const [field, keyword, id, name] of [['tag', '動', 1, '動作'], ['va', 'bob', 2, 'Bob']]) {
      const result = await page({ field, keyword, sortBy: 'name', sort: 'asc' });
      expect(result.totalCount, field).to.equal(1);
      expect(result.items[0], field).to.include({ id, name });
    }
  });
});
