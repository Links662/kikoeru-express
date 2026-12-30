// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const fs = require('fs');
const path = require('path');
const knexFactory = require('knex');
const sqlite3 = require('sqlite3');

const { config } = require('../config');
const {
  DEFAULT_USER_SETTINGS,
  USER_SETTING_KEYS,
  USER_SETTING_RANGES,
  getCurrentUsername,
  getUserSettings,
  saveUserSettings
} = require('../userSettings');

const migrationPath = path.join(
  __dirname,
  '../db-migrations/20261230_add_user_settings.sql'
);

const exec = (database, sql) => new Promise((resolve, reject) => {
  database.exec(sql, err => err ? reject(err) : resolve());
});

const all = (database, sql) => new Promise((resolve, reject) => {
  database.all(sql, (err, rows) => err ? reject(err) : resolve(rows));
});

describe('user settings', function () {
  let database;

  beforeEach(async function () {
    database = knexFactory({
      client: 'sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true
    });

    await database.schema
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
        table.timestamp('updated_at').notNullable().defaultTo(database.fn.now());
        table.primary(['user_name', 'key']);
      });

    await database('t_user').insert([
      { name: 'admin', password: 'hash-admin', group: 'administrator', disabled: 0 },
      { name: 'alice', password: 'hash-alice', group: 'user', disabled: 0 },
      { name: 'bob', password: 'hash-bob', group: 'user', disabled: 0 }
    ]);
  });

  afterEach(async function () {
    await database.destroy();
  });

  it('returns the defaults when a user has no settings rows', async function () {
    const settings = await getUserSettings('alice', database);

    expect(settings).to.deep.equal(DEFAULT_USER_SETTINGS);
    expect(settings).to.deep.equal({
      pageSize: 12,
      listPageSize: 50,
      recentCount: 20,
      rewindSeekTime: 5,
      forwardSeekTime: 30
    });
  });

  it('merges partial updates and keeps users isolated', async function () {
    await saveUserSettings('alice', { pageSize: 24, rewindSeekTime: 10 }, database);
    await saveUserSettings('bob', { pageSize: 36 }, database);
    await saveUserSettings('alice', { listPageSize: 80 }, database);

    expect(await getUserSettings('alice', database)).to.deep.equal({
      ...DEFAULT_USER_SETTINGS,
      pageSize: 24,
      listPageSize: 80,
      rewindSeekTime: 10
    });
    expect(await getUserSettings('bob', database)).to.deep.equal({
      ...DEFAULT_USER_SETTINGS,
      pageSize: 36
    });
    expect(await getUserSettings('admin', database)).to.deep.equal(DEFAULT_USER_SETTINGS);

    const rows = await database('t_user_setting')
      .select('user_name', 'key', 'value', 'updated_at')
      .orderBy([{ column: 'user_name', order: 'asc' }, { column: 'key', order: 'asc' }]);
    expect(rows.map(row => ({
      user_name: row.user_name,
      key: row.key,
      value: row.value
    }))).to.deep.equal([
      { user_name: 'alice', key: 'listPageSize', value: '80' },
      { user_name: 'alice', key: 'pageSize', value: '24' },
      { user_name: 'alice', key: 'rewindSeekTime', value: '10' },
      { user_name: 'bob', key: 'pageSize', value: '36' }
    ]);
    rows.forEach((row) => {
      expect(row.updated_at).to.be.a('string').and.not.equal('');
    });
  });

  it('accepts every range boundary value', async function () {
    const update = {};
    for (const key of USER_SETTING_KEYS) {
      update[key] = USER_SETTING_RANGES[key].max;
    }

    const saved = await saveUserSettings('alice', update, database);
    expect(saved).to.deep.equal(update);

    const fromMinimum = {};
    for (const key of USER_SETTING_KEYS) {
      fromMinimum[key] = USER_SETTING_RANGES[key].min;
    }
    expect(await saveUserSettings('alice', fromMinimum, database)).to.deep.equal(fromMinimum);
  });

  it('rejects empty, unknown, non-object and out-of-range updates with 422', async function () {
    const invalidUpdates = [
      [{}, '没有需要保存的设置项'],
      [{ foo: 1 }, '未知的设置项'],
      [{ pageSize: '12' }, 'pageSize'],
      [{ pageSize: 12.5 }, 'pageSize'],
      [{ pageSize: 0 }, 'pageSize'],
      [{ pageSize: 101 }, 'pageSize'],
      [{ listPageSize: 201 }, 'listPageSize'],
      [{ recentCount: 101 }, 'recentCount'],
      [{ rewindSeekTime: 0 }, 'rewindSeekTime'],
      [{ forwardSeekTime: 301 }, 'forwardSeekTime'],
      [null, 'settings 必须为对象'],
      [[], 'settings 必须为对象']
    ];

    for (const [update, messagePart] of invalidUpdates) {
      let error;
      try {
        await saveUserSettings('alice', update, database);
      } catch (err) {
        error = err;
      }

      expect(error, JSON.stringify(update)).to.be.an('error');
      expect(error.status).to.equal(422);
      expect(error.message).to.include(messagePart);
    }

    expect(await database('t_user_setting').select()).to.have.length(0);
  });

  it('falls back to defaults for corrupt or unknown stored values', async function () {
    await database('t_user_setting').insert([
      { user_name: 'alice', key: 'pageSize', value: 'not-json' },
      { user_name: 'alice', key: 'recentCount', value: '1000' },
      { user_name: 'alice', key: 'unknownKey', value: '42' }
    ]);

    expect(await getUserSettings('alice', database)).to.deep.equal(DEFAULT_USER_SETTINGS);
  });

  it('resolves the current username from the authentication mode', function () {
    const originalAuth = config.auth;
    try {
      config.auth = true;
      expect(getCurrentUsername({ user: { name: 'alice' } })).to.equal('alice');

      config.auth = false;
      expect(getCurrentUsername({})).to.equal('admin');
    } finally {
      config.auth = originalAuth;
    }
  });
});

describe('user settings migration', function () {
  it('creates the table, copies legacy values, removes legacy keys and is repeatable', async function () {
    const database = new sqlite3.Database(':memory:');
    const sql = fs.readFileSync(migrationPath, 'utf8');

    try {
      await exec(database, `
        PRAGMA foreign_keys = ON;
        CREATE TABLE t_user (name TEXT PRIMARY KEY);
        CREATE TABLE t_app_setting (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO t_user (name) VALUES ('admin'), ('alice'), ('bob');
        INSERT INTO t_app_setting (key, value) VALUES
          ('pageSize', '36'),
          ('listPageSize', '50'),
          ('recentCount', '20'),
          ('rewindSeekTime', '10'),
          ('forwardSeekTime', '30'),
          ('tagLanguage', '"zh-cn"'),
          ('maxParallelism', '16');
      `);

      await exec(database, sql);

      const columns = await all(database, 'PRAGMA table_info(t_user_setting)');
      expect(columns.map(column => column.name)).to.deep.equal([
        'user_name',
        'key',
        'value',
        'updated_at'
      ]);
      expect(columns.map(column => column.type)).to.deep.equal(['TEXT', 'TEXT', 'TEXT', 'TEXT']);
      expect(columns.filter(column => column.pk > 0)
        .sort((a, b) => a.pk - b.pk)
        .map(column => column.name)).to.deep.equal(['user_name', 'key']);
      const updatedAt = columns.find(column => column.name === 'updated_at');
      expect(updatedAt.notnull).to.equal(1);
      expect(updatedAt.dflt_value).to.include('CURRENT_TIMESTAMP');

      const foreignKeys = await all(database, 'PRAGMA foreign_key_list(t_user_setting)');
      expect(foreignKeys).to.have.length(1);
      expect(foreignKeys[0]).to.deep.include({
        table: 't_user',
        from: 'user_name',
        to: 'name',
        on_update: 'CASCADE',
        on_delete: 'CASCADE'
      });

      const expectedValues = {
        pageSize: '36',
        listPageSize: '50',
        recentCount: '20',
        rewindSeekTime: '10',
        forwardSeekTime: '30'
      };

      const readRows = () => all(database, `
        SELECT user_name, key, value, updated_at
        FROM t_user_setting
        ORDER BY user_name, key
      `);

      let rows = await readRows();
      expect(rows).to.have.length(15);
      for (const row of rows) {
        expect(row.value).to.equal(expectedValues[row.key]);
        expect(row.updated_at).to.be.a('string').and.not.equal('');
      }

      const remainingLegacyKeys = await all(database, `
        SELECT key FROM t_app_setting
        WHERE key IN ('pageSize', 'listPageSize', 'recentCount', 'rewindSeekTime', 'forwardSeekTime')
      `);
      expect(remainingLegacyKeys).to.deep.equal([]);
      expect(await all(database, `
        SELECT key, value FROM t_app_setting ORDER BY key
      `)).to.deep.equal([
        { key: 'maxParallelism', value: '16' },
        { key: 'tagLanguage', value: '"zh-cn"' }
      ]);
      expect(await all(database, 'PRAGMA foreign_key_check')).to.deep.equal([]);

      // 已有用户设置不覆盖：把 bob 的 pageSize 改成 99，再把旧全局键放回去重新执行迁移。
      await exec(database, `
        UPDATE t_user_setting SET value = '99' WHERE user_name = 'bob' AND key = 'pageSize';
        INSERT INTO t_app_setting (key, value) VALUES ('pageSize', '12');
      `);
      await exec(database, sql);
      rows = await readRows();
      expect(rows).to.have.length(15);
      const bobPageSize = rows.find(row => row.user_name === 'bob' && row.key === 'pageSize');
      expect(bobPageSize.value).to.equal('99');
      expect(await all(database, "SELECT key FROM t_app_setting WHERE key = 'pageSize'"))
        .to.deep.equal([]);

      // 没有任何旧键时再次执行，不应改变已有行。
      await exec(database, sql);
      expect(await readRows()).to.have.length(15);
      expect(await all(database, 'PRAGMA foreign_key_check')).to.deep.equal([]);

      // 删除用户时个人设置级联清理。
      await exec(database, "DELETE FROM t_user WHERE name = 'bob'");
      expect(await all(database, "SELECT user_name FROM t_user_setting WHERE user_name = 'bob'"))
        .to.deep.equal([]);
      expect(await all(database, 'SELECT user_name FROM t_user_setting'))
        .to.have.length(10);
      expect(await all(database, 'PRAGMA foreign_key_check')).to.deep.equal([]);
    } finally {
      await new Promise(resolve => database.close(resolve));
    }
  });
});
