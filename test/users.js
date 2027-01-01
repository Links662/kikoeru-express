const assert = require('node:assert/strict');
const createKnex = require('knex');
const { updateUser, getUserWithPassword } = require('../database/db');

describe('user updates', function () {
  let database;

  beforeEach(async function () {
    database = createKnex({
      client: 'sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true
    });

    await database.schema.createTable('t_user', (table) => {
      table.string('name').primary();
      table.string('password').notNullable();
      table.string('group').notNullable();
      table.integer('disabled').notNullable().defaultTo(0);
    });

    await database('t_user').insert([
      { name: 'admin', password: 'hash-admin', group: 'administrator', disabled: 0 },
      { name: 'admin-a', password: 'hash-a', group: 'administrator', disabled: 0 },
      { name: 'admin-b', password: 'hash-b', group: 'administrator', disabled: 0 },
      { name: 'listener', password: 'hash-c', group: 'user', disabled: 0 }
    ]);
  });

  afterEach(async function () {
    await database.destroy();
  });

  it('persists only the requested fields and reports which changed', async function () {
    const name = 'listener';
    let expected = { group: 'user', password: 'hash-c' };
    for (const patch of [{ group: 'administrator' }, { password: 'new-hash' }, { group: 'user', password: 'both' }]) {
      const result = await updateUser({ name, ...patch }, database);
      assert.equal(result.groupChanged, 'group' in patch);
      assert.equal(result.passwordChanged, 'password' in patch);
      expected = { ...expected, ...patch };
      const { group, password } = await database('t_user').where({ name }).first();
      assert.deepEqual({ group, password }, expected);
    }
  });

  it('reads the stored password hash only for existing accounts', async function () {
    const { name, password, group } = await getUserWithPassword('listener', database);
    assert.deepEqual({ name, password, group }, { name: 'listener', password: 'hash-c', group: 'user' });
    assert.equal(await getUserWithPassword('missing-user', database), undefined);
  });

  it('protects the built-in admin and the last enabled administrator', async function () {
    const rejectDemotion = async name => {
      await assert.rejects(updateUser({ name, group: 'user' }, database), { status: 403 });
      assert.equal((await database('t_user').where({ name }).first()).group, 'administrator');
    };
    await rejectDemotion('admin');
    await database('t_user').whereIn('name', ['admin-b', 'admin']).update({ disabled: 1 });
    await rejectDemotion('admin-a');
  });
});
