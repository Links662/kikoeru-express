// eslint-disable-next-line node/no-unpublished-require
const { expect } = require('chai');
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3');
const { runtimeDefaults } = require('../config');

const { promisify } = require('node:util');
const migration = name => fs.readFileSync(path.join(__dirname, '../db-migrations', name), 'utf8');

describe('runtime settings migration', function () {
  let database, exec, all;
  const settingsSql = migration('20261125_split_runtime_config_to_sqlite.sql');

  beforeEach(async function () {
    database = new sqlite3.Database(':memory:');
    exec = promisify(database.exec.bind(database));
    all = promisify(database.all.bind(database));
    await exec(settingsSql);
  });

  afterEach(() => promisify(database.close.bind(database))());

  it('seeds defaults and removes obsolete settings on rerun', async function () {
    const tables = await all("SELECT name FROM sqlite_master WHERE type = 'table'");
    expect(tables.map(row => row.name)).to.include.members(['t_app_setting', 't_root_folder']);
    const rows = await all('SELECT key, value FROM t_app_setting');
    expect(rows).to.deep.include({ key: 'pageSize', value: '12' });
    for (const { key, value } of rows) {
      if (Object.hasOwn(runtimeDefaults, key)) expect(value, key).to.equal(JSON.stringify(runtimeDefaults[key]));
    }
    await exec(`INSERT INTO t_app_setting (key, value) VALUES
      ('checkUpdate', 'true'), ('offloadMedia', 'true'), ('httpsEnabled', 'true');`);
    await exec(settingsSql);
    expect(await all("SELECT key FROM t_app_setting WHERE key IN ('checkUpdate', 'offloadMedia', 'httpsEnabled')")).to.be.empty;
    expect(await all('PRAGMA foreign_key_check')).to.be.empty;
  });

  it('backfills work roots, preserves the metadata view and enforces the foreign key', async function () {
    await exec(`
      CREATE TABLE t_circle (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE t_tag (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE t_va (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE r_tag_work (tag_id INTEGER, work_id INTEGER);
      CREATE TABLE r_va_work (va_id TEXT, work_id INTEGER);
      CREATE TABLE t_work (
        id INTEGER PRIMARY KEY, root_folder TEXT NOT NULL, dir TEXT NOT NULL, title TEXT NOT NULL,
        circle_id INTEGER NOT NULL, nsfw INTEGER NOT NULL DEFAULT 1, subtitle INTEGER NOT NULL DEFAULT 0,
        release TEXT, dl_count INTEGER, price INTEGER, review_count INTEGER, rate_count INTEGER,
        rate_average_2dp REAL, rate_count_detail TEXT, rank TEXT, insert_time DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO t_circle (id, name) VALUES (1, 'circle');
      INSERT INTO t_root_folder (name, path, max_recursion_depth) VALUES ('media', '/media', 2);
      INSERT INTO t_work (root_folder, dir, title, circle_id) VALUES ('media', 'RJ123456', 'title', 1);
    `);
    await exec(migration('20261125_add_work_root_folder_id.sql'));
    const columns = await all('PRAGMA table_info(t_work)');
    expect(columns.map(column => column.name)).not.to.include('root_folder');
    const foreignKeys = await all('PRAGMA foreign_key_list(t_work)');
    expect(foreignKeys.find(key => key.from === 'root_folder_id')).to.deep.include({
      table: 't_root_folder', from: 'root_folder_id', to: 'id',
      on_update: 'CASCADE', on_delete: 'RESTRICT', match: 'NONE'
    });
    expect(await all('SELECT root_folder_id FROM t_work')).to.deep.equal([{ root_folder_id: 1 }]);
    expect(await all('SELECT circle_name, subtitle FROM staticMetadata')).to.deep.equal([{ circle_name: 'circle', subtitle: 0 }]);
    expect(await all('PRAGMA foreign_key_check')).to.be.empty;
  });
});
