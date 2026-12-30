// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const express = require('express');
const knexFactory = require('knex');

const { config } = require('../config');
const db = require('../database/db');
const { registerUserSocket, unregisterUserSocket } = require('../state/userSockets');
const metadataRoutes = require('../routes/metadata');
const reviewRoutes = require('../routes/review');
const configRoutes = require('../routes/config');
const historyRoutes = require('../routes/history');

const encodeUser = user => encodeURIComponent(JSON.stringify(user));

const makeWorksQuery = (calls, params) => {
  const state = { username: params.username, limit: undefined, offset: undefined };
  const builder = {
    clearSelect: () => builder,
    count: () => Promise.resolve([{ count: 0 }]),
    offset: (value) => {
      state.offset = value;
      return builder;
    },
    limit: (value) => {
      state.limit = value;
      calls.push({ ...state });
      return builder;
    },
    orderBy: () => builder,
    then: (resolve) => resolve([])
  };
  return builder;
};

describe('user settings propagation to routes', function () {
  let database;
  let server;
  let baseUrl;
  let originalAuth;
  let originalKnex;
  let originalFunctions;
  let worksQueries;
  let labelQueries;
  let reviewQueries;
  let historyLimits;

  const request = async (method, path, { body, user } = {}) => {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (user !== undefined) headers['x-test-user'] = encodeUser(user);

    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    let data;
    try {
      data = await response.json();
    } catch (err) {
      data = undefined;
    }
    return { status: response.status, data };
  };

  const createSettingsDatabase = async () => {
    const knex = knexFactory({
      client: 'sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true
    });

    await knex.schema
      .createTable('t_user', table => {
        table.string('name').primary();
        table.string('password').notNullable();
        table.string('group').notNullable();
        table.integer('disabled').notNullable().defaultTo(0);
      })
      .createTable('t_user_setting', table => {
        table.string('user_name').notNullable().references('name').inTable('t_user')
          .onUpdate('CASCADE').onDelete('CASCADE');
        table.string('key').notNullable();
        table.text('value').notNullable();
        table.timestamp('updated_at').notNullable().defaultTo(knex.fn.now());
        table.primary(['user_name', 'key']);
      });

    await knex('t_user').insert([
      { name: 'admin', password: 'hash-admin', group: 'administrator', disabled: 0 },
      { name: 'alice', password: 'hash-alice', group: 'user', disabled: 0 },
      { name: 'bob', password: 'hash-bob', group: 'user', disabled: 0 }
    ]);

    await knex('t_user_setting').insert([
      { user_name: 'alice', key: 'pageSize', value: '2' },
      { user_name: 'alice', key: 'listPageSize', value: '5' },
      { user_name: 'alice', key: 'recentCount', value: '3' },
      { user_name: 'alice', key: 'rewindSeekTime', value: '9' },
      { user_name: 'alice', key: 'forwardSeekTime', value: '42' }
    ]);

    return knex;
  };

  before(async function () {
    originalAuth = config.auth;
    originalKnex = db.knex;
    originalFunctions = {
      getWorksByConditions: db.getWorksByConditions,
      getLabelsPage: db.getLabelsPage,
      getRecentWorkIds: db.getRecentWorkIds,
      getWorksWithReviews: db.getWorksWithReviews,
      getHistoryGroupByWorkId: db.getHistoryGroupByWorkId,
      insertHistory: db.insertHistory,
      getHistoryByWorkId: db.getHistoryByWorkId
    };
    config.auth = true;

    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      const header = req.headers['x-test-user'];
      if (typeof header === 'string' && header !== '') {
        try {
          req.user = JSON.parse(decodeURIComponent(header));
        } catch (err) {
          return next(err);
        }
      }
      return next();
    });
    app.use('/api/review', reviewRoutes);
    app.use('/api/history', historyRoutes);
    app.use('/api/config', configRoutes);
    app.use('/api', metadataRoutes);

    server = await new Promise((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async function () {
    config.auth = originalAuth;
    db.knex = originalKnex;
    Object.assign(db, originalFunctions);
    await new Promise(resolve => server.close(resolve));
  });

  beforeEach(async function () {
    worksQueries = [];
    labelQueries = [];
    reviewQueries = [];
    historyLimits = [];
    database = await createSettingsDatabase();
    db.knex = database;

    db.getWorksByConditions = params => makeWorksQuery(worksQueries, params);
    db.getLabelsPage = async (params) => {
      labelQueries.push(params);
      return { items: [], totalCount: 0, currentPage: params.page };
    };
    db.getRecentWorkIds = async () => new Map();
    db.getWorksWithReviews = async (params) => {
      reviewQueries.push(params);
      return { works: [], totalCount: 0 };
    };
    db.getHistoryGroupByWorkId = async (username, limit) => {
      historyLimits.push({ username, limit });
      return [];
    };
    db.insertHistory = async () => {};
    db.getHistoryByWorkId = async () => ({
      work_id: 1,
      file_index: 0,
      file_name: 'track',
      play_time: 0,
      total_time: 10,
      nsfw: 0
    });
  });

  afterEach(async function () {
    db.knex = originalKnex;
    await database.destroy();
  });

  it('uses the current user pageSize for works and review pagination', async function () {
    const alice = { name: 'alice', group: 'user' };
    const bob = { name: 'bob', group: 'user' };

    const aliceWorks = await request('GET', '/api/works?page=2', { user: alice });
    expect(aliceWorks.status).to.equal(200);
    expect(aliceWorks.data.pagination.pageSize).to.equal(2);
    expect(worksQueries[worksQueries.length - 1]).to.include({
      username: 'alice',
      limit: 2,
      offset: 2
    });

    const bobWorks = await request('GET', '/api/works?page=1', { user: bob });
    expect(bobWorks.status).to.equal(200);
    expect(bobWorks.data.pagination.pageSize).to.equal(12);
    expect(worksQueries[worksQueries.length - 1]).to.include({
      username: 'bob',
      limit: 12,
      offset: 0
    });

    const aliceReview = await request('GET', '/api/review?page=2', { user: alice });
    expect(aliceReview.status).to.equal(200);
    expect(aliceReview.data.pagination.pageSize).to.equal(2);
    expect(reviewQueries[0]).to.include({ username: 'alice', limit: 2, offset: 2 });
  });

  it('uses the current user listPageSize for circle/tag/va lists', async function () {
    const alice = { name: 'alice', group: 'user' };
    const bob = { name: 'bob', group: 'user' };

    const aliceCircles = await request('GET', '/api/circles?page=2', { user: alice });
    expect(aliceCircles.status).to.equal(200);
    expect(aliceCircles.data.pagination.pageSize).to.equal(5);
    expect(labelQueries[0]).to.include({
      field: 'circle',
      username: 'alice',
      page: 2,
      pageSize: 5
    });

    const bobTags = await request('GET', '/api/tags?page=1', { user: bob });
    expect(bobTags.status).to.equal(200);
    expect(bobTags.data.pagination.pageSize).to.equal(50);
    expect(labelQueries[1]).to.include({
      field: 'tag',
      username: 'bob',
      page: 1,
      pageSize: 50
    });
  });

  it('uses the current user recentCount for recent history and its socket event', async function () {
    const alice = { name: 'alice', group: 'user' };
    const bob = { name: 'bob', group: 'user' };

    const aliceRecent = await request('GET', '/api/history/recent', { user: alice });
    expect(aliceRecent.status).to.equal(200);
    expect(historyLimits[0]).to.deep.equal({ username: 'alice', limit: 3 });

    // 真实注册一个属于 alice 的 Socket，验证 HISTORY_UPDATED 的 limit 也来自个人设置。
    const delivered = [];
    const socket = {
      connected: true,
      emit: (event, payload) => delivered.push({ event, payload })
    };
    registerUserSocket('alice', socket);
    try {
      const write = await request('PUT', '/api/history', {
        user: alice,
        body: { work_id: 1, file_index: 0, file_name: 'track', play_time: 0, total_time: 10 }
      });
      expect(write.status).to.equal(200);
      expect(delivered).to.have.length(1);
      expect(delivered[0].event).to.equal('HISTORY_UPDATED');
      expect(delivered[0].payload.limit).to.equal(3);
      expect(delivered[0].payload.history.work_id).to.equal(1);
    } finally {
      unregisterUserSocket('alice', socket);
    }

    const bobRecent = await request('GET', '/api/history/recent', { user: bob });
    expect(bobRecent.status).to.equal(200);
    expect(historyLimits[1]).to.deep.equal({ username: 'bob', limit: 20 });
  });

  it('returns the current user player settings from /api/config/shared', async function () {
    const alice = await request('GET', '/api/config/shared', {
      user: { name: 'alice', group: 'user' }
    });
    expect(alice.status).to.equal(200);
    expect(alice.data).to.deep.equal({
      sharedConfig: { rewindSeekTime: 9, forwardSeekTime: 42 }
    });

    const bob = await request('GET', '/api/config/shared', {
      user: { name: 'bob', group: 'user' }
    });
    expect(bob.status).to.equal(200);
    expect(bob.data).to.deep.equal({
      sharedConfig: { rewindSeekTime: 5, forwardSeekTime: 30 }
    });
  });
});
