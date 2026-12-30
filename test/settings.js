// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const express = require('express');
const knexFactory = require('knex');

const {
  config,
  runtimeDefaults,
  getRuntimeConfig,
  setRuntimeConfig
} = require('../config');
const { loadRuntimeSettings, saveRuntimeSettings } = require('../settings');
const configRoutes = require('../routes/config');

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

  it('keeps the five per-user settings out of global runtime settings', function () {
    const removedKeys = [
      'pageSize',
      'listPageSize',
      'recentCount',
      'rewindSeekTime',
      'forwardSeekTime'
    ];

    removedKeys.forEach((key) => {
      expect(runtimeDefaults).to.not.have.property(key);
      expect(config).to.not.have.property(key);
    });
  });

  it('loads runtime settings and ordered root folders from SQLite', async function () {
    await knex('t_app_setting').insert([
      { key: 'expiresIn', value: '3600' },
      { key: 'retry', value: '3' },
      // 迁移前遗留的旧全站键不再进入运行时配置。
      { key: 'pageSize', value: '36' }
    ]);
    const [firstId] = await knex('t_root_folder').insert({
      name: 'first', path: '/first', max_recursion_depth: 1
    });
    const [secondId] = await knex('t_root_folder').insert({
      name: 'second', path: '/second', max_recursion_depth: 3
    });

    await loadRuntimeSettings(knex);

    expect(config.expiresIn).to.equal(3600);
    expect(config.retry).to.equal(3);
    expect(config.dlsiteTimeout).to.equal(10000);
    expect(config.tagLanguage).to.equal('zh-cn');
    expect(config).to.not.have.property('pageSize');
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

    expect(config.expiresIn).to.equal(3600);
    expect(config.skipCleanup).to.equal(true);
    expect(config.tagLanguage).to.equal('zh-tw');
    expect(config.rootFolders).to.deep.equal([
      { id: rootId, name: 'renamed', path: '/moved', maxRecursionDepth: 3 }
    ]);
    expect(settingsByKey.expiresIn).to.equal('3600');
    expect(settingsByKey.skipCleanup).to.equal('true');
    expect(settingsByKey.tagLanguage).to.equal('"zh-tw"');
    expect(settingsByKey).to.not.have.property('pageSize');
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
    await saveRuntimeSettings({ tagLanguage: 'zh-tw', retry: 7 }, knex);

    expect(config.tagLanguage).to.equal('zh-tw');
    expect(config.retry).to.equal(7);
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
  it('does not expose the five per-user settings', async function () {
    const previousAuth = config.auth;
    config.auth = false;
    const app = express();
    app.use('/api/config', configRoutes);
    const server = await new Promise((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });

    try {
      const response = await fetch(
        `http://127.0.0.1:${server.address().port}/api/config/admin`
      );
      const data = await response.json();

      expect(response.status).to.equal(200);
      expect(data.config).to.include({
        tagLanguage: config.tagLanguage,
        expiresIn: config.expiresIn
      });
      ['pageSize', 'listPageSize', 'recentCount', 'rewindSeekTime', 'forwardSeekTime']
        .forEach((key) => {
          expect(data.config).to.not.have.property(key);
        });
    } finally {
      config.auth = previousAuth;
      await new Promise(resolve => server.close(resolve));
    }
  });
});
