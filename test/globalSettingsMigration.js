const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const sqlite3 = require('sqlite3');

const migration = name => fs.readFileSync(path.join(__dirname, '../db-migrations', name), 'utf8');

describe('drop legacy user settings table migration', function () {
  it('is safe before creation, after personal settings migration and on rerun', async function () {
    const database = new sqlite3.Database(':memory:');
    const exec = promisify(database.exec.bind(database));
    const all = promisify(database.all.bind(database));
    const tables = async () => (await all("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"))
      .map(row => row.name);
    const drop = migration('20261231_drop_user_settings.sql');
    try {
      await exec('CREATE TABLE t_app_setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);');
      await exec(drop);
      assert.deepEqual(await tables(), ['t_app_setting']);
      await exec(`
        CREATE TABLE t_user (name TEXT PRIMARY KEY);
        INSERT INTO t_user VALUES ('admin'), ('alice');
        INSERT INTO t_app_setting VALUES
          ('pageSize', '12'), ('listPageSize', '50'), ('recentCount', '20'),
          ('rewindSeekTime', '5'), ('forwardSeekTime', '30'), ('tagLanguage', '"zh-cn"');
      `);
      await exec(migration('20261230_add_user_settings.sql'));
      assert.equal((await all('SELECT * FROM t_user_setting')).length, 10);
      for (let run = 0; run < 2; run++) {
        await exec(drop);
        assert.deepEqual(await tables(), ['t_app_setting', 't_user']);
      }
      assert.deepEqual(await all('SELECT name FROM t_user ORDER BY name'), [{ name: 'admin' }, { name: 'alice' }]);
      assert.deepEqual(await all('SELECT * FROM t_app_setting'), [{ key: 'tagLanguage', value: '"zh-cn"' }]);
      assert.deepEqual(await all('PRAGMA foreign_key_check'), []);
    } finally {
      await promisify(database.close.bind(database))();
    }
  });
});
