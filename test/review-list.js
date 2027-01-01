const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const knex = require('knex');
const db = require('../database/db');
const review = require('../routes/review');
const { getWorksWithReviews } = db;

describe('review list sorting', function () {
  let database;

  before(async function () {
    database = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await database.schema
      .createTable('t_work', table => {
        table.integer('id').primary();
        table.string('release');
        table.integer('dl_count');
      })
      .createTable('t_review', table => {
        table.integer('work_id');
        table.string('user_name');
        table.integer('rating');
        table.string('review_text');
        table.string('progress');
        table.timestamp('updated_at');
        table.primary(['work_id', 'user_name']);
      });
    await database.raw('CREATE VIEW staticMetadata AS SELECT id, release, dl_count FROM t_work');
    await database('t_work').insert([
      { id: 1, release: '2026-02-01', dl_count: 60 },
      { id: 2, release: '2026-03-01', dl_count: 20 },
      { id: 3, release: '2026-01-01', dl_count: 30 },
      { id: 4, release: '2026-04-01', dl_count: 50 },
      { id: 5, release: '2026-05-01', dl_count: 10 }
    ]);
    const record = { user_name: 'alice', progress: 'marked', review_text: 'note', rating: 4, updated_at: '2026-11-24 12:00:00' };
    await database('t_review').insert([
      { ...record, work_id: 1 },
      { ...record, work_id: 2, rating: 5, updated_at: '2026-11-24 12:00:00.100' },
      { ...record, work_id: 3, rating: 3, updated_at: '2026-11-24 12:00:00.100' },
      { ...record, work_id: 4, progress: 'listened', updated_at: '2027-01-01 00:00:00' },
      { ...record, work_id: 5, user_name: 'bob', updated_at: '2027-01-01 00:00:00' }
    ]);
  });

  after(async function () {
    if (database) await database.destroy();
  });

  const query = options => getWorksWithReviews({ username: 'alice', filter: 'marked', ...options }, database);

  it('orders by the original timestamp and keeps equal timestamps stable across pages', async function () {
    const firstPage = await query({ limit: 2 });
    const secondPage = await query({ orderBy: 'updated_at', limit: 2, offset: 2 });
    assert.deepEqual(firstPage.works.map(work => work.id), [2, 3]);
    assert.deepEqual(secondPage.works.map(work => work.id), [1]);
    assert.equal(firstPage.totalCount, 3);
    assert.equal(secondPage.totalCount, 3);
    assert.match(firstPage.works[0].updated_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    assert.equal(Object.hasOwn(firstPage.works[0], 'updatedAt'), false);
    assert.deepEqual((await query({ orderBy: 'updated_at', sortOption: 'asc' })).works.map(work => work.id), [1, 2, 3]);
  });

  it('supports only the documented sort keys', async function () {
    for (const [orderBy, ids] of [
      ['rating', [2, 1, 3]], ['dl_count', [1, 3, 2]], ['release', [2, 1, 3]]
    ]) {
      assert.deepEqual((await query({ orderBy })).works.map(work => work.id), ids);
    }
    await assert.rejects(query({ orderBy: 'updatedAt' }), { status: 400 });
  });

  it('answers with 400 for the removed alias or any unknown sort key', async function () {
    const app = express();
    app.use('/api/review', (req, res, next) => {
      req.user = { name: 'alice' };
      next();
    }, review);
    const calls = [];
    db.getWorksWithReviews = async options => {
      calls.push(options.orderBy);
      return { works: [], totalCount: 0 };
    };
    const server = app.listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const url = `http://127.0.0.1:${server.address().port}/api/review`;
      for (const order of ['updatedAt', 'obsolete', '']) {
        const response = await fetch(`${url}?sort_by=${order}`);
        assert.equal(response.status, 400);
        assert.ok((await response.json()).errors.some(error => error.param === 'sort_by'));
      }
      const oldParameter = await fetch(`${url}?order=updated_at`);
      assert.equal(oldParameter.status, 400);
      await oldParameter.json();
      assert.deepEqual(calls, []);
      const response = await fetch(`${url}?sort_by=updated_at`);
      assert.equal(response.status, 200);
      await response.json();
      assert.deepEqual(calls, ['updated_at']);
    } finally {
      db.getWorksWithReviews = getWorksWithReviews;
      await new Promise(resolve => server.close(resolve));
    }
  });
});
