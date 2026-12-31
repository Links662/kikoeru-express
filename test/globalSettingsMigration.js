// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3');

const dropMigrationPath = path.join(
  __dirname,
  '../db-migrations/20261231_drop_user_settings.sql'
);
const userSettingsMigrationPath = path.join(
  __dirname,
  '../db-migrations/20261230_add_user_settings.sql'
);

const exec = (database, sql) => new Promise((resolve, reject) => {
  database.exec(sql, err => err ? reject(err) : resolve());
});

const all = (database, sql) => new Promise((resolve, reject) => {
  database.all(sql, (err, rows) => err ? reject(err) : resolve(rows));
});

const tableNames = async database => {
  const rows = await all(
    database,
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
  );
  return rows.map(row => row.name);
};

describe('drop legacy user settings table migration', function () {
  it('drops t_user_setting after the per-user migration, keeps other tables and is idempotent', async function () {
    const database = new sqlite3.Database(':memory:');

    try {
      await exec(database, `
        CREATE TABLE t_user (
          name TEXT PRIMARY KEY,
          password TEXT NOT NULL,
          group_name TEXT NOT NULL,
          disabled INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE t_app_setting (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO t_user (name, password, group_name) VALUES
          ('admin', 'hash-admin', 'administrator'),
          ('alice', 'hash-alice', 'user');
        INSERT INTO t_app_setting (key, value) VALUES
          ('pageSize', '12'),
          ('listPageSize', '50'),
          ('recentCount', '20'),
          ('rewindSeekTime', '5'),
          ('forwardSeekTime', '30'),
          ('tagLanguage', '"zh-cn"');
      `);

      await exec(database, fs.readFileSync(userSettingsMigrationPath, 'utf8'));
      expect(await tableNames(database)).to.include('t_user_setting');

      const dropSql = fs.readFileSync(dropMigrationPath, 'utf8');
      await exec(database, dropSql);

      const tablesAfterDrop = await tableNames(database);
      expect(tablesAfterDrop).to.not.include('t_user_setting');
      expect(tablesAfterDrop).to.include.members(['t_user', 't_app_setting']);

      const users = await all(database, 'SELECT name FROM t_user ORDER BY name');
      expect(users).to.deep.equal([{ name: 'admin' }, { name: 'alice' }]);
      const tagLanguage = await all(
        database,
        "SELECT value FROM t_app_setting WHERE key = 'tagLanguage'"
      );
      expect(tagLanguage).to.deep.equal([{ value: '"zh-cn"' }]);
      const foreignKeyErrors = await all(database, 'PRAGMA foreign_key_check');
      expect(foreignKeyErrors).to.deep.equal([]);

      // 再次执行不应该报错。
      await exec(database, dropSql);
      expect((await tableNames(database))).to.not.include('t_user_setting');
    } finally {
      await new Promise(resolve => database.close(resolve));
    }
  });

  it('is safe when t_user_setting was never created', async function () {
    const database = new sqlite3.Database(':memory:');

    try {
      await exec(database, `
        CREATE TABLE t_app_setting (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
      await exec(database, fs.readFileSync(dropMigrationPath, 'utf8'));
      expect(await tableNames(database)).to.deep.equal(['t_app_setting']);
    } finally {
      await new Promise(resolve => database.close(resolve));
    }
  });
});
