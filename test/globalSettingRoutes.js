// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const express = require('express');
const knexFactory = require('knex');

const { config, getRuntimeConfig, setRuntimeConfig } = require('../config');
const { saveRuntimeSettings } = require('../settings');
const db = require('../database/db');
const { registerUserSocket, unregisterUserSocket } = require('../state/userSockets');
const metadataRoutes = require('../routes/metadata');
const reviewRoutes = require('../routes/review');
const configRoutes = require('../routes/config');
const historyRoutes = require('../routes/history');

const encodeUser = user => encodeURIComponent(JSON.stringify(user));

// 五个全局参数；与遗留的 t_user_setting 中 alice 的值刻意不同，用于验证接口不再按用户读取。
const GLOBAL_SETTINGS = {
  pageSize: 2,
  listPageSize: 7,
  recentCount: 3,
  rewindSeekTime: 9,
  forwardSeekTime: 42
};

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

describe('global settings propagation to routes', function () {
  let database;
  let server;
  let baseUrl;
  let originalAuth;
  let originalRuntimeSettings;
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

  const createRouteDatabase = async () => {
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
      })
      .createTable('t_app_setting', table => {
        table.string('key').primary();
        table.text('value').notNullable();
        table.timestamp('updated_at').notNullable().defaultTo(knex.fn.now());
      });

    await knex('t_user').insert([
      { name: 'admin', password: 'hash-admin', group: 'administrator', disabled: 0 },
      { name: 'alice', password: 'hash-alice', group: 'user', disabled: 0 },
      { name: 'bob', password: 'hash-bob', group: 'user', disabled: 0 }
    ]);

    // 遗留的个人设置数据；接口已不再读取它，保留在库中仅供手动迁移参考。
    await knex('t_user_setting').insert([
      { user_name: 'alice', key: 'pageSize', value: '11' },
      { user_name: 'alice', key: 'listPageSize', value: '22' },
      { user_name: 'alice', key: 'recentCount', value: '33' },
      { user_name: 'alice', key: 'rewindSeekTime', value: '44' },
      { user_name: 'alice', key: 'forwardSeekTime', value: '55' }
    ]);

    return knex;
  };

  before(async function () {
    originalAuth = config.auth;
    originalRuntimeSettings = getRuntimeConfig();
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
    setRuntimeConfig(originalRuntimeSettings);
    db.knex = originalKnex;
    Object.assign(db, originalFunctions);
    await new Promise(resolve => server.close(resolve));
  });

  beforeEach(async function () {
    worksQueries = [];
    labelQueries = [];
    reviewQueries = [];
    historyLimits = [];
    database = await createRouteDatabase();
    db.knex = database;
    await saveRuntimeSettings(GLOBAL_SETTINGS, database);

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
    setRuntimeConfig(originalRuntimeSettings);
    db.knex = originalKnex;
    await database.destroy();
  });

  it('serves identical works and review pagination for every user from global pageSize', async function () {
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

    const bobWorks = await request('GET', '/api/works?page=2', { user: bob });
    expect(bobWorks.status).to.equal(200);
    expect(bobWorks.data.pagination.pageSize).to.equal(2);
    expect(worksQueries[worksQueries.length - 1]).to.include({
      username: 'bob',
      limit: 2,
      offset: 2
    });

    const aliceReview = await request('GET', '/api/review?page=2', { user: alice });
    expect(aliceReview.status).to.equal(200);
    expect(aliceReview.data.pagination.pageSize).to.equal(2);
    expect(reviewQueries[0]).to.include({ username: 'alice', limit: 2, offset: 2 });

    const bobReview = await request('GET', '/api/review?page=2', { user: bob });
    expect(bobReview.status).to.equal(200);
    expect(bobReview.data.pagination.pageSize).to.equal(2);
    expect(reviewQueries[1]).to.include({ username: 'bob', limit: 2, offset: 2 });
  });

  it('uses global listPageSize for circle, tag and va lists of every user', async function () {
    const alice = { name: 'alice', group: 'user' };
    const bob = { name: 'bob', group: 'user' };

    const aliceCircles = await request('GET', '/api/circles?page=2', { user: alice });
    expect(aliceCircles.status).to.equal(200);
    expect(aliceCircles.data.pagination.pageSize).to.equal(7);
    expect(labelQueries[0]).to.include({
      field: 'circle',
      username: 'alice',
      page: 2,
      pageSize: 7
    });

    const bobTags = await request('GET', '/api/tags?page=1', { user: bob });
    expect(bobTags.status).to.equal(200);
    expect(bobTags.data.pagination.pageSize).to.equal(7);
    expect(labelQueries[1]).to.include({
      field: 'tag',
      username: 'bob',
      page: 1,
      pageSize: 7
    });

    const aliceVas = await request('GET', '/api/vas?page=1', { user: alice });
    expect(aliceVas.status).to.equal(200);
    expect(aliceVas.data.pagination.pageSize).to.equal(7);
    expect(labelQueries[2]).to.include({
      field: 'va',
      username: 'alice',
      page: 1,
      pageSize: 7
    });
  });

  it('uses global recentCount for recent history and HISTORY_UPDATED of every user', async function () {
    const alice = { name: 'alice', group: 'user' };
    const bob = { name: 'bob', group: 'user' };

    const aliceRecent = await request('GET', '/api/history/recent', { user: alice });
    expect(aliceRecent.status).to.equal(200);
    expect(historyLimits[0]).to.deep.equal({ username: 'alice', limit: 3 });

    // 真实注册一个属于 alice 的 Socket，验证 HISTORY_UPDATED 的 limit 也来自全局配置。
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
    expect(historyLimits[1]).to.deep.equal({ username: 'bob', limit: 3 });
  });

  it('returns the same global player settings from /api/config/shared for every user', async function () {
    const alice = { name: 'alice', group: 'user' };
    const bob = { name: 'bob', group: 'user' };
    const expected = {
      sharedConfig: { rewindSeekTime: 9, forwardSeekTime: 42 }
    };

    const aliceShared = await request('GET', '/api/config/shared', { user: alice });
    expect(aliceShared.status).to.equal(200);
    expect(aliceShared.data).to.deep.equal(expected);

    const bobShared = await request('GET', '/api/config/shared', { user: bob });
    expect(bobShared.status).to.equal(200);
    expect(bobShared.data).to.deep.equal(expected);

    // 认证关闭时也读取同一组全局值，不再回退到 admin 的个人设置。
    const previousAuth = config.auth;
    config.auth = false;
    try {
      const anonymous = await request('GET', '/api/config/shared');
      expect(anonymous.status).to.equal(200);
      expect(anonymous.data).to.deep.equal(expected);
    } finally {
      config.auth = previousAuth;
    }
  });

  it('ignores legacy t_user_setting rows that differ from the global values', async function () {
    const legacyRows = await database('t_user_setting')
      .select('key', 'value')
      .where('user_name', '=', 'alice')
      .orderBy('key', 'asc');

    expect(legacyRows).to.have.length(5);
    expect(legacyRows.every(row => row.value !== JSON.stringify(GLOBAL_SETTINGS[row.key]))).to.equal(true);

    const alice = { name: 'alice', group: 'user' };
    const aliceShared = await request('GET', '/api/config/shared', { user: alice });
    expect(aliceShared.data).to.deep.equal({
      sharedConfig: { rewindSeekTime: 9, forwardSeekTime: 42 }
    });

    const aliceWorks = await request('GET', '/api/works?page=1', { user: alice });
    expect(aliceWorks.data.pagination.pageSize).to.equal(2);
  });
});
