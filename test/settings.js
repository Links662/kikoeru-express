// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const express = require('express');
const knexFactory = require('knex');

const {
  config,
  runtimeDefaults,
  getRuntimeConfig,
  getPageSize,
  getListPageSize,
  sharedConfigHandle,
  setRuntimeConfig
} = require('../config');
const { loadRuntimeSettings, saveRuntimeSettings } = require('../settings');
const db = require('../database/db');
const configRoutes = require('../routes/config');

const GLOBAL_SETTING_KEYS = [
  'pageSize',
  'listPageSize',
  'recentCount',
  'rewindSeekTime',
  'forwardSeekTime'
];

describe('SQLite runtime settings', function () {
  let knex;
  let originalRuntimeSettings;

  beforeEach(async function () {
    originalRuntimeSettings = getRuntimeConfig();
    knex = knexFactory({
      client: 'sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true
    });

    await knex.schema.createTable('t_app_setting', table => {
      table.string('key').primary();
      table.text('value').notNullable();
      table.timestamp('updated_at').defaultTo(knex.fn.now());
    });
    await knex.schema.createTable('t_root_folder', table => {
      table.increments('id');
      table.string('name').notNullable().unique();
      table.text('path').notNullable().unique();
      table.integer('max_recursion_depth').notNullable().defaultTo(2);
    });
    await knex.schema.createTable('t_work', table => {
      table.increments('id');
      table.integer('root_folder_id').notNullable();
      table.string('dir').notNullable();
    });
    await knex.schema.createTable('t_tag', table => {
      table.increments('id');
      table.string('name').notNullable();
    });
    await knex.schema.createTable('t_tag_translation', table => {
      table.integer('id').notNullable();
      table.string('locale').notNullable();
      table.string('name').notNullable();
      table.primary(['id', 'locale']);
    });
  });

  afterEach(async function () {
    setRuntimeConfig(originalRuntimeSettings);
    await knex.destroy();
  });

  it('restores the five content and player settings as global runtime defaults', function () {
    expect(runtimeDefaults).to.include({
      pageSize: 12,
      listPageSize: 50,
      recentCount: 20,
      rewindSeekTime: 5,
      forwardSeekTime: 30
    });
    GLOBAL_SETTING_KEYS.forEach((key) => {
      expect(config, key).to.have.property(key, runtimeDefaults[key]);
    });
  });

  it('loads runtime settings and ordered root folders from SQLite', async function () {
    await knex('t_app_setting').insert([
      { key: 'pageSize', value: '36' },
      { key: 'rewindSeekTime', value: '10' }
    ]);
    const [firstId] = await knex('t_root_folder').insert({
      name: 'first', path: '/first', max_recursion_depth: 1
    });
    const [secondId] = await knex('t_root_folder').insert({
      name: 'second', path: '/second', max_recursion_depth: 3
    });

    await loadRuntimeSettings(knex);

    expect(config.pageSize).to.equal(36);
    expect(config.rewindSeekTime).to.equal(10);
    expect(config.forwardSeekTime).to.equal(30);
    expect(config.expiresIn).to.equal(2592000);
    expect(config.tagLanguage).to.equal('zh-cn');
    expect(getPageSize()).to.equal(36);
    expect(getListPageSize()).to.equal(50);
    expect(sharedConfigHandle.export()).to.deep.equal({
      rewindSeekTime: 10,
      forwardSeekTime: 30
    });
    expect(config.rootFolders).to.deep.equal([
      { id: firstId, name: 'first', path: '/first', maxRecursionDepth: 1 },
      { id: secondId, name: 'second', path: '/second', maxRecursionDepth: 3 }
    ]);
  });

  it('persists runtime settings and root folders in one transaction', async function () {
    const [rootId] = await knex('t_root_folder').insert({
      name: 'media',
      path: '/media',
      max_recursion_depth: 2
    });
    await knex('t_work').insert({
      dir: 'RJ123456',
      root_folder_id: rootId
    });

    await saveRuntimeSettings({
      pageSize: 48,
      listPageSize: 80,
      recentCount: 15,
      rewindSeekTime: 10,
      forwardSeekTime: 45,
      expiresIn: 3600,
      skipCleanup: true,
      tagLanguage: 'zh-tw',
      rootFolders: [
        { id: rootId, name: 'renamed', path: '/moved', maxRecursionDepth: 3 }
      ]
    }, knex);

    const settings = await knex('t_app_setting').orderBy('key');
    const settingsByKey = Object.fromEntries(settings.map(item => [item.key, item.value]));
    const roots = await knex('t_root_folder').select();
    const works = await knex('t_work').select();

    expect(config).to.include({
      pageSize: 48,
      listPageSize: 80,
      recentCount: 15,
      rewindSeekTime: 10,
      forwardSeekTime: 45,
      expiresIn: 3600,
      skipCleanup: true,
      tagLanguage: 'zh-tw'
    });
    expect(config.rootFolders).to.deep.equal([
      { id: rootId, name: 'renamed', path: '/moved', maxRecursionDepth: 3 }
    ]);
    expect(settingsByKey.pageSize).to.equal('48');
    expect(settingsByKey.listPageSize).to.equal('80');
    expect(settingsByKey.recentCount).to.equal('15');
    expect(settingsByKey.rewindSeekTime).to.equal('10');
    expect(settingsByKey.forwardSeekTime).to.equal('45');
    expect(settingsByKey.expiresIn).to.equal('3600');
    expect(settingsByKey.skipCleanup).to.equal('true');
    expect(settingsByKey.tagLanguage).to.equal('"zh-tw"');
    expect(roots).to.have.length(1);
    expect(roots[0]).to.include({
      id: rootId,
      name: 'renamed',
      path: '/moved',
      max_recursion_depth: 3
    });
    expect(works[0]).to.include({
      root_folder_id: rootId,
      dir: 'RJ123456'
    });
  });

  it('writes translations into t_tag only when the global language changes', async function () {
    await knex('t_tag').insert({ id: 14, name: '旧名称' });
    await knex('t_tag').insert({ id: 15, name: '旧名称' });
    await knex('t_tag_translation').insert([
      { id: 14, locale: 'ja-jp', name: '恋人同士' },
      { id: 14, locale: 'zh-cn', name: '情侣' },
      { id: 14, locale: 'zh-tw', name: '情侶/戀人' },
      { id: 15, locale: 'ja-jp', name: '恋人同士' }
    ]);

    await saveRuntimeSettings({ tagLanguage: 'zh-tw' }, knex);
    expect((await knex('t_tag').where('id', 14).first()).name).to.equal('情侶/戀人');
    expect((await knex('t_tag').where('id', 15).first()).name).to.equal('旧名称');

    await knex('t_tag_translation')
      .where({ id: 14, locale: 'zh-tw' })
      .update({ name: '新譯名' });
    await saveRuntimeSettings({ tagLanguage: 'zh-tw', pageSize: 24 }, knex);

    expect(config.tagLanguage).to.equal('zh-tw');
    expect(config.pageSize).to.equal(24);
    expect((await knex('t_tag').where('id', 14).first()).name).to.equal('情侶/戀人');
  });

  it('refuses to load when the migration has not been applied', async function () {
    await knex.schema.dropTable('t_app_setting');

    try {
      await loadRuntimeSettings(knex);
      throw new Error('expected loadRuntimeSettings to fail');
    } catch (err) {
      expect(err.message).to.include('no such table');
      expect(err.message).to.not.include('db-migrations');
    }
  });
});

describe('admin config route', function () {
  let knex;
  let server;
  let baseUrl;
  let originalRuntimeSettings;
  let previousAuth;
  let previousKnex;
  let previousFreezeConfigFile;

  const requestConfig = async (method, body) => {
    const response = await fetch(`${baseUrl}/api/config/admin`, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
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

  beforeEach(async function () {
    originalRuntimeSettings = getRuntimeConfig();
    previousAuth = config.auth;
    previousKnex = db.knex;
    previousFreezeConfigFile = process.env.FREEZE_CONFIG_FILE;
    config.auth = false;
    process.env.FREEZE_CONFIG_FILE = '1';

    knex = knexFactory({
      client: 'sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true
    });
    await knex.schema.createTable('t_app_setting', table => {
      table.string('key').primary();
      table.text('value').notNullable();
      table.timestamp('updated_at').defaultTo(knex.fn.now());
    });
    db.knex = knex;

    const app = express();
    app.use(express.json());
    app.use('/api/config', configRoutes);
    server = await new Promise((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async function () {
    setRuntimeConfig(originalRuntimeSettings);
    config.auth = previousAuth;
    db.knex = previousKnex;
    if (previousFreezeConfigFile === undefined) {
      delete process.env.FREEZE_CONFIG_FILE;
    } else {
      process.env.FREEZE_CONFIG_FILE = previousFreezeConfigFile;
    }
    await new Promise(resolve => server.close(resolve));
    await knex.destroy();
  });

  it('returns the five global settings from /api/config/admin', async function () {
    const response = await requestConfig('GET');

    expect(response.status).to.equal(200);
    GLOBAL_SETTING_KEYS.forEach((key) => {
      expect(response.data.config, key).to.have.property(key, runtimeDefaults[key]);
    });
  });

  it('saves the five global settings through /api/config/admin', async function () {
    const nextSettings = {
      pageSize: 24,
      listPageSize: 80,
      recentCount: 15,
      rewindSeekTime: 10,
      forwardSeekTime: 45
    };

    const response = await requestConfig('PUT', { config: nextSettings });

    expect(response.status).to.equal(200);
    expect(config).to.include(nextSettings);
    expect(response.data.config).to.include(nextSettings);
    expect(getPageSize()).to.equal(24);
    expect(getListPageSize()).to.equal(80);
    expect(sharedConfigHandle.export()).to.deep.equal({
      rewindSeekTime: 10,
      forwardSeekTime: 45
    });

    const rows = await knex('t_app_setting')
      .select('key', 'value')
      .whereIn('key', GLOBAL_SETTING_KEYS)
      .orderBy('key', 'asc');
    expect(Object.fromEntries(rows.map(row => [row.key, row.value]))).to.deep.equal({
      pageSize: '24',
      listPageSize: '80',
      recentCount: '15',
      rewindSeekTime: '10',
      forwardSeekTime: '45'
    });
  });

  it('rejects out-of-range values without saving or changing the runtime config', async function () {
    const before = getRuntimeConfig();
    const invalidSettings = [
      { pageSize: 0 },
      { pageSize: 101 },
      { listPageSize: 201 },
      { recentCount: 101 },
      { rewindSeekTime: 61 },
      { forwardSeekTime: 301 },
      { pageSize: 12.5 },
      { pageSize: 'abc' },
      { pageSize: null }
    ];

    for (const settings of invalidSettings) {
      const response = await requestConfig('PUT', { config: settings });
      expect(response.status, JSON.stringify(settings)).to.equal(422);
    }

    expect(await knex('t_app_setting').select()).to.have.length(0);
    expect(getRuntimeConfig()).to.deep.equal(before);
  });

  it('accepts the lower and upper bounds of the five global settings', async function () {
    const lower = {
      pageSize: 1,
      listPageSize: 1,
      recentCount: 1,
      rewindSeekTime: 1,
      forwardSeekTime: 1
    };
    const upper = {
      pageSize: 100,
      listPageSize: 200,
      recentCount: 100,
      rewindSeekTime: 60,
      forwardSeekTime: 300
    };

    const lowerResponse = await requestConfig('PUT', { config: lower });
    expect(lowerResponse.status).to.equal(200);
    expect(config).to.include(lower);

    const upperResponse = await requestConfig('PUT', { config: upper });
    expect(upperResponse.status).to.equal(200);
    expect(config).to.include(upper);
  });
});
