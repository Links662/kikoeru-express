const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const knex = require('knex');
const { config } = require('../config');
const db = require('../database/db');
const review = require('../routes/review');

describe('PUT /api/review/note', function () {
  const updateUserReviewNote = db.updateUserReviewNote;
  let database;
  let server;
  let originalAuth;

  before(async function () {
    originalAuth = config.auth;
    config.auth = true;
    database = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await database.schema.createTable('t_review', table => {
      table.string('user_name');
      table.integer('work_id');
      table.integer('rating');
      table.string('review_text');
      table.timestamp('updated_at').defaultTo(database.fn.now());
      table.string('progress');
      table.primary(['user_name', 'work_id']);
    });
    db.updateUserReviewNote = (...args) => updateUserReviewNote(...args, database);

    const app = express();
    app.use(express.json());
    app.use('/api/review', (req, res, next) => {
      req.user = { name: 'alice' };
      next();
    }, review);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
  });

  after(async function () {
    db.updateUserReviewNote = updateUserReviewNote;
    config.auth = originalAuth;
    if (server) await new Promise(resolve => server.close(resolve));
    if (database) await database.destroy();
  });

  beforeEach(async function () {
    await database('t_review').del();
  });

  const putNote = async (body, status = 200) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/review/note`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    assert.equal(response.status, status);
    return response.json();
  };

  it('does not run combined mutations with legacy query or body names', async function () {
    const updateUserReview = db.updateUserReview;
    let writes = 0;
    db.updateUserReview = async () => { writes += 1; };
    try {
      const url = `http://127.0.0.1:${server.address().port}/api/review`;
      for (const [suffix, body] of [
        ['?starOnly=false', { work_id: 42, rating: 4, review_text: 'short note' }],
        ['?star_only=false', { work_id: 42, rating: 4, reviewText: 'short note' }]
      ]) {
        const response = await fetch(url + suffix, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body)
        });
        assert.equal(response.status, 400);
        await response.json();
      }
      assert.equal(writes, 0);
    } finally {
      db.updateUserReview = updateUserReview;
    }
  });

  it('saves a note without rating or listening progress', async function () {
    const { record } = await putNote({ work_id: 42, review_text: '喜欢最后一轨\n会再听一次' });
    assert.deepEqual(Object.keys(record).sort(), ['review_text', 'updated_at']);
    assert.match(record.updated_at, /^\d{4}-\d{2}-\d{2} /);
    const row = await database('t_review').where({ user_name: 'alice', work_id: 42 }).first();
    assert.equal(row.review_text, '喜欢最后一轨\n会再听一次');
    assert.equal(record.review_text, row.review_text);
    assert.equal(row.rating, null);
    assert.equal(row.progress, null);
  });

  it('never overwrites an existing rating or progress, and scopes edits to the current user', async function () {
    await database('t_review').insert([
      { user_name: 'alice', work_id: 42, review_text: '旧短评', rating: 5, progress: 'listened', updated_at: '2020-01-01 00:00:00' },
      { user_name: 'bob', work_id: 42, review_text: '别人的短评', rating: 3, progress: 'marked', updated_at: '2020-01-01 00:00:00' }
    ]);
    await putNote({ work_id: 42, review_text: '无效请求', rating: 1, progress: 'replay', user_name: 'bob' }, 400);
    const { record } = await putNote({ work_id: 42, review_text: '新短评' });
    assert.equal(record.review_text, '新短评');
    assert.ok(record.updated_at > '2020-01-01');
    const rows = await database('t_review').select('user_name', 'rating', 'progress', 'review_text').orderBy('user_name');
    assert.deepEqual(rows, [
      { user_name: 'alice', rating: 5, progress: 'listened', review_text: '新短评' },
      { user_name: 'bob', rating: 3, progress: 'marked', review_text: '别人的短评' }
    ]);
  });

  it('clears only the note and does not create a blank review for an untouched work', async function () {
    await database('t_review').insert({ user_name: 'alice', work_id: 42, review_text: '旧短评', rating: 4, progress: 'marked' });
    const cleared = await putNote({ work_id: 42, review_text: '' });
    assert.equal(cleared.record.review_text, '');
    assert.deepEqual((await putNote({ work_id: 43, review_text: '' })).record, { review_text: '', updated_at: null });
    const rows = await database('t_review').select('work_id', 'rating', 'progress', 'review_text');
    assert.deepEqual(rows, [{ work_id: 42, rating: 4, progress: 'marked', review_text: '' }]);
  });

  it('rejects invalid note values instead of treating them as clear requests', async function () {
    await database('t_review').insert({ user_name: 'alice', work_id: 42, review_text: '原有短评' });
    for (const value of [undefined, null, 42, true, { text: '短评' }, ['短评']]) {
      const { errors } = await putNote({ work_id: 42, review_text: value }, 400);
      assert.ok(errors.some(error => error.param === 'review_text'));
    }
    for (const workId of [0, -1, 'not-a-work-id']) {
      const { errors } = await putNote({ work_id: workId, review_text: '不能保存' }, 400);
      assert.ok(errors.some(error => error.param === 'work_id'));
    }
    await putNote({ work_id: 42, reviewText: '旧字段不能保存' }, 400);
    assert.equal((await database('t_review').first()).review_text, '原有短评');
  });
});
