// eslint-disable-next-line node/no-unpublished-require
const { expect } = require('chai');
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
  let originalAuth, originalRuntimeSettings, originalDb;
  const worksQueries = [];
  const labelQueries = [];
  const reviewQueries = [];
  const historyLimits = [];
  const track = { work_id: 1, file_index: 0, file_name: 'track', play_time: 0, total_time: 10 };

  const request = async (path, username, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, {
      method: body ? 'PUT' : 'GET',
      headers: { 'content-type': 'application/json', 'x-test-user': username || '' },
      body: JSON.stringify(body)
    });
    expect(response.status, `${username}: ${path}`).to.equal(200);
    return response.json();
  };

  before(async function () {
    originalAuth = config.auth;
    originalRuntimeSettings = getRuntimeConfig();
    config.auth = true;
    database = knexFactory({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await database.schema
      .createTable('t_app_setting', table => {
        table.string('key').primary();
        table.text('value').notNullable();
        table.timestamp('updated_at');
      })
      .createTable('t_user_setting', table => {
        table.string('user_name').notNullable();
        table.string('key').notNullable();
        table.text('value').notNullable();
        table.primary(['user_name', 'key']);
      });
    await database('t_user_setting').insert(Object.entries(GLOBAL_SETTINGS).map(([key, value]) => ({
      user_name: 'alice', key, value: JSON.stringify(value + 1)
    })));
    await saveRuntimeSettings(GLOBAL_SETTINGS, database);

    const stubs = {
      knex: database,
      getWorksByConditions: params => makeWorksQuery(worksQueries, params),
      getLabelsPage: async params => {
        labelQueries.push(params);
        return { items: [], totalCount: 0, currentPage: params.page };
      },
      getRecentWorkIds: async () => new Map(),
      getWorksWithReviews: async params => {
        reviewQueries.push(params);
        return { works: [], totalCount: 0 };
      },
      getHistoryGroupByWorkId: async (username, limit) => {
        historyLimits.push({ username, limit });
        return [];
      },
      insertHistory: async () => {},
      getHistoryByWorkId: async () => ({ ...track, nsfw: 0 })
    };
    originalDb = Object.fromEntries(Object.keys(stubs).map(key => [key, db[key]]));
    Object.assign(db, stubs);

    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      const name = req.get('x-test-user');
      if (name) req.user = { name, group: 'user' };
      next();
    });
    app.use('/api/review', reviewRoutes);
    app.use('/api/history', historyRoutes);
    app.use('/api/config', configRoutes);
    app.use('/api', metadataRoutes);
    server = app.listen(0, '127.0.0.1');
    await require('node:events').once(server, 'listening');
  });

  after(async function () {
    config.auth = originalAuth;
    setRuntimeConfig(originalRuntimeSettings);
    Object.assign(db, originalDb);
    if (server) await new Promise(resolve => server.close(resolve));
    await database.destroy();
  });

  it('paginates works and reviews globally while scoping queries to each user', async function () {
    for (const username of ['alice', 'bob']) {
      for (const [route, queries] of [['works', worksQueries], ['review', reviewQueries]]) {
        const { pagination } = await request(`${route}?page=2`, username);
        expect(pagination.page_size, route).to.equal(2);
        expect(queries.pop(), route).to.include({ username, limit: 2, offset: 2 });
      }
    }
  });

  it('uses listPageSize for every label type', async function () {
    for (const [field, username, page] of [['circle', 'alice', 2], ['tag', 'bob', 1], ['va', 'alice', 1]]) {
      const { pagination } = await request(`${field}s?page=${page}`, username);
      expect(pagination.page_size, field).to.equal(7);
      expect(labelQueries.pop()).to.include({ field, username, page, pageSize: 7 });
    }
  });

  it('applies recentCount to user history and socket updates', async function () {
    for (const username of ['alice', 'bob']) {
      await request('history/recent', username);
      expect(historyLimits.pop()).to.deep.equal({ username, limit: 3 });
    }
    const delivered = [];
    const socket = { connected: true, emit: (event, payload) => delivered.push({ event, payload }) };
    registerUserSocket('alice', socket);
    try {
      await request('history', 'alice', track);
      expect(delivered).to.deep.equal([{
        event: 'HISTORY_UPDATED', payload: { history: { ...track, track_id: null, nsfw: false }, limit: 3 }
      }]);
    } finally {
      unregisterUserSocket('alice', socket);
    }
  });

  it('ignores legacy player settings with or without authentication', async function () {
    const expected = { shared_config: { rewind_seek_time: 9, forward_seek_time: 42 } };
    try {
      for (const name of ['alice', 'bob', null]) {
        config.auth = Boolean(name);
        expect(await request('config/shared', name)).to.deep.equal(expected);
      }
    } finally {
      config.auth = true;
    }
  });
});
