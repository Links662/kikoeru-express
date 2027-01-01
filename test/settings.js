// eslint-disable-next-line node/no-unpublished-require
const { expect } = require('chai');
const assert = require('node:assert/strict');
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

const defaults = { pageSize: 12, listPageSize: 50, recentCount: 20, rewindSeekTime: 5, forwardSeekTime: 30 };
const upper = { pageSize: 100, listPageSize: 200, recentCount: 100, rewindSeekTime: 60, forwardSeekTime: 300 };
const apiSettings = ({ pageSize, listPageSize, recentCount, rewindSeekTime, forwardSeekTime }) => ({
  page_size: pageSize,
  list_page_size: listPageSize,
  recent_count: recentCount,
  rewind_seek_time: rewindSeekTime,
  forward_seek_time: forwardSeekTime
});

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

  const checkPersisted = async expected => {
    const rows = await knex('t_app_setting').select('key', 'value');
    const saved = Object.fromEntries(rows.map(({ key, value }) => [key, value]));
    expect(config).to.include(expected);
    for (const [key, value] of Object.entries(expected)) {
      expect(saved[key], key).to.equal(JSON.stringify(value));
    }
  };

  it('loads SQLite overrides and ordered roots over global defaults', async function () {
    expect(runtimeDefaults).to.include(defaults);
    expect(config).to.include(defaults);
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

    expect(config).to.include({ ...defaults, pageSize: 36, rewindSeekTime: 10, expiresIn: 2592000, tagLanguage: 'zh-cn' });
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

  it('persists settings and renamed roots without breaking work references', async function () {
    const [id] = await knex('t_root_folder').insert({ name: 'media', path: '/media' });
    const work = { dir: 'RJ123456', root_folder_id: id };
    await knex('t_work').insert(work);
    const settings = {
      pageSize: 48, listPageSize: 80, recentCount: 15, rewindSeekTime: 10, forwardSeekTime: 45,
      expiresIn: 3600, skipCleanup: true, tagLanguage: 'zh-tw'
    };
    const rootFolders = [{ id, name: 'renamed', path: '/moved', maxRecursionDepth: 3 }];
    await saveRuntimeSettings({ ...settings, rootFolders }, knex);
    await checkPersisted(settings);
    expect(config.rootFolders).to.deep.equal(rootFolders);
    expect(await knex('t_root_folder')).to.deep.equal([{ id, name: 'renamed', path: '/moved', max_recursion_depth: 3 }]);
    expect(await knex('t_work').first()).to.include(work);
    setRuntimeConfig(runtimeDefaults);
    await loadRuntimeSettings(knex);
    expect(config).to.deep.include({ ...settings, rootFolders });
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

    await assert.rejects(loadRuntimeSettings(knex), err =>
      err.message.includes('no such table') && !err.message.includes('db-migrations'));
  });

  describe('admin config route', function () {
    let server, previousAuth, previousKnex, previousFreeze;

    before(async function () {
      previousAuth = config.auth;
      previousKnex = db.knex;
      previousFreeze = process.env.FREEZE_CONFIG_FILE;
      config.auth = false;
      process.env.FREEZE_CONFIG_FILE = '1';
      const app = express();
      app.use(express.json());
      app.use('/api/config', configRoutes);
      server = app.listen(0, '127.0.0.1');
      await require('node:events').once(server, 'listening');
    });

    beforeEach(() => { db.knex = knex; });
    afterEach(() => { db.knex = previousKnex; });

    after(async function () {
      config.auth = previousAuth;
      if (previousFreeze === undefined) delete process.env.FREEZE_CONFIG_FILE;
      else process.env.FREEZE_CONFIG_FILE = previousFreeze;
      await new Promise(resolve => server.close(resolve));
    });

    const request = async (settings, status = 200) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/config/admin`, {
        method: settings ? 'PUT' : 'GET',
        headers: { 'content-type': 'application/json' },
        body: settings ? JSON.stringify({ config: settings }) : undefined
      });
      assert.equal(response.status, status, JSON.stringify(settings));
      return (await response.json()).config;
    };

    it('returns safe defaults and persists both bounds for all five settings', async function () {
      const initial = await request();
      expect(initial).to.include(apiSettings(defaults));
      expect(initial).not.to.have.any.keys('jwtsecret', 'jwt_secret', 'pageSize');
      const lower = Object.fromEntries(Object.keys(upper).map(key => [key, 1]));
      for (const values of [lower, upper]) {
        const saved = await request(apiSettings(values));
        expect(saved).to.include(apiSettings(values));
        expect(saved).not.to.have.any.keys('jwtsecret', 'jwt_secret', 'pageSize');
        await checkPersisted(values);
        expect(getPageSize()).to.equal(values.pageSize);
        expect(getListPageSize()).to.equal(values.listPageSize);
        const { rewindSeekTime, forwardSeekTime } = values;
        expect(sharedConfigHandle.export()).to.deep.equal({ rewindSeekTime, forwardSeekTime });
      }
    });

    it('maps nested storage roots without changing the internal configuration or SQLite shape', async function () {
      const dto = { name: 'media', path: '/media', max_recursion_depth: 8 };
      const saved = await request({ root_folders: [dto] });
      const [root] = saved.root_folders;
      expect(root).to.deep.equal({ id: root.id, ...dto });
      expect((await request()).root_folders).to.deep.equal(saved.root_folders);
      expect(config.rootFolders).to.deep.equal([{ id: root.id, name: 'media', path: '/media', maxRecursionDepth: 8 }]);
      expect(await knex('t_root_folder')).to.deep.equal(saved.root_folders);
    });

    it('rejects invalid values and old wire keys without changing memory or SQLite', async function () {
      const before = getRuntimeConfig();
      for (const [key, max] of Object.entries(apiSettings(upper))) await request({ [key]: max + 1 }, 422);
      for (const pageSize of [0, 12.5, 'abc', null]) await request({ page_size: pageSize }, 422);
      await request({ pageSize: 24 }, 422);
      await request({ rootFolders: [] }, 422);
      await request({ root_folders: [{ name: 'media', path: '/media', maxRecursionDepth: 4 }] }, 422);
      expect(await knex('t_app_setting')).to.be.empty;
      expect(await knex('t_root_folder')).to.be.empty;
      expect(getRuntimeConfig()).to.deep.equal(before);
    });
  });
});
