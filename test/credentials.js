// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const express = require('express');
const knexFactory = require('knex');

const { config } = require('../config');
const db = require('../database/db');
const credentialsRoutes = require('../routes/credentials');
const configRoutes = require('../routes/config');
const {
  hashPassword,
  verifyPassword,
  generateRandomPassword
} = require('../auth/password');

const DEFAULT_SETTINGS = {
  pageSize: 12,
  listPageSize: 50,
  recentCount: 20,
  rewindSeekTime: 5,
  forwardSeekTime: 30
};

const encodeUser = user => encodeURIComponent(JSON.stringify(user));

describe('credential routes', function () {
  this.timeout(30000);

  let server;
  let baseUrl;
  let originalAuth;
  let originalKnex;
  let originalUpdateUser;
  let originalGetUserWithPassword;
  let storedHash;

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

  const createSettingsDatabase = async () => {
    const database = knexFactory({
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

    return database;
  };

  const stubGetUser = ({ name = 'alice', group = 'user', passwordHash = storedHash } = {}) => {
    db.getUserWithPassword = async requestedName => (
      requestedName === name
        ? { name, password: passwordHash, group, disabled: 0 }
        : undefined
    );
  };

  const stubUpdateUser = (handler) => {
    const calls = [];
    db.updateUser = async changes => {
      calls.push(changes);
      if (handler) return handler(changes);
      return {
        name: changes.name,
        group: changes.group || 'user',
        groupChanged: changes.group !== undefined,
        passwordChanged: changes.password !== undefined
      };
    };
    return calls;
  };

  before(async function () {
    originalAuth = config.auth;
    originalKnex = db.knex;
    originalUpdateUser = db.updateUser;
    originalGetUserWithPassword = db.getUserWithPassword;
    storedHash = await hashPassword('old-password');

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
    app.use('/api/credentials', credentialsRoutes);
    app.use('/api/config', configRoutes);

    server = await new Promise((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async function () {
    config.auth = originalAuth;
    db.knex = originalKnex;
    db.updateUser = originalUpdateUser;
    db.getUserWithPassword = originalGetUserWithPassword;
    await new Promise(resolve => server.close(resolve));
  });

  afterEach(function () {
    config.auth = true;
    db.knex = originalKnex;
    db.updateUser = originalUpdateUser;
    db.getUserWithPassword = originalGetUserWithPassword;
  });

  describe('personal settings', function () {
    it('saves only the current user settings and returns merged defaults', async function () {
      const database = await createSettingsDatabase();
      db.knex = database;
      try {
        const alice = { name: 'alice', group: 'user' };
        const put = await request('PUT', '/api/credentials/settings', {
          user: alice,
          // 请求体里的 username 不能把设置写到别人名下。
          body: { username: 'bob', settings: { pageSize: '24', recentCount: 10 } }
        });

        expect(put.status).to.equal(200);
        expect(put.data).to.deep.equal({
          message: '设置已保存.',
          settings: { ...DEFAULT_SETTINGS, pageSize: 24, recentCount: 10 }
        });

        const rows = await database('t_user_setting')
          .select('user_name', 'key', 'value')
          .orderBy('key', 'asc');
        expect(rows).to.deep.equal([
          { user_name: 'alice', key: 'pageSize', value: '24' },
          { user_name: 'alice', key: 'recentCount', value: '10' }
        ]);

        const aliceGet = await request('GET', '/api/credentials/settings', { user: alice });
        expect(aliceGet.status).to.equal(200);
        expect(aliceGet.data).to.deep.equal({ settings: put.data.settings });

        const bobGet = await request('GET', '/api/credentials/settings', {
          user: { name: 'bob', group: 'user' }
        });
        expect(bobGet.status).to.equal(200);
        expect(bobGet.data).to.deep.equal({ settings: DEFAULT_SETTINGS });
      } finally {
        db.knex = originalKnex;
        await database.destroy();
      }
    });

    it('rejects empty, unknown and invalid settings with 422 without writing', async function () {
      const database = await createSettingsDatabase();
      db.knex = database;
      try {
        const alice = { name: 'alice', group: 'user' };
        const invalidBodies = [
          {},
          { settings: null },
          { settings: [] },
          { settings: {} },
          { settings: { unknown: 1 } },
          { settings: { pageSize: 0 } },
          { settings: { pageSize: 101 } },
          { settings: { listPageSize: 201 } },
          { settings: { recentCount: 101 } },
          { settings: { rewindSeekTime: 61 } },
          { settings: { forwardSeekTime: 301 } },
          { settings: { pageSize: 12.5 } },
          { settings: { pageSize: 'abc' } }
        ];

        for (const body of invalidBodies) {
          const response = await request('PUT', '/api/credentials/settings', { user: alice, body });
          expect(response.status, JSON.stringify(body)).to.equal(422);
        }

        expect(await database('t_user_setting').select()).to.have.length(0);
      } finally {
        db.knex = originalKnex;
        await database.destroy();
      }
    });

    it('uses the admin settings when authentication is disabled', async function () {
      const database = await createSettingsDatabase();
      db.knex = database;
      const previousAuth = config.auth;
      config.auth = false;
      try {
        const put = await request('PUT', '/api/credentials/settings', {
          body: { settings: { rewindSeekTime: 20 } }
        });
        expect(put.status).to.equal(200);
        expect(put.data.settings.rewindSeekTime).to.equal(20);

        expect(await database('t_user_setting').select('user_name', 'key', 'value'))
          .to.deep.equal([{ user_name: 'admin', key: 'rewindSeekTime', value: '20' }]);

        const get = await request('GET', '/api/credentials/settings');
        expect(get.status).to.equal(200);
        expect(get.data.settings).to.deep.equal({ ...DEFAULT_SETTINGS, rewindSeekTime: 20 });
      } finally {
        config.auth = previousAuth;
        db.knex = originalKnex;
        await database.destroy();
      }
    });

    it('returns each user player settings from /api/config/shared', async function () {
      const database = await createSettingsDatabase();
      db.knex = database;
      const previousAuth = config.auth;
      try {
        await database('t_user_setting').insert([
          { user_name: 'alice', key: 'rewindSeekTime', value: '10' },
          { user_name: 'alice', key: 'forwardSeekTime', value: '40' },
          { user_name: 'bob', key: 'rewindSeekTime', value: '7' },
          { user_name: 'admin', key: 'forwardSeekTime', value: '90' }
        ]);

        const alice = await request('GET', '/api/config/shared', {
          user: { name: 'alice', group: 'user' }
        });
        expect(alice.status).to.equal(200);
        expect(alice.data).to.deep.equal({
          sharedConfig: { rewindSeekTime: 10, forwardSeekTime: 40 }
        });

        const bob = await request('GET', '/api/config/shared', {
          user: { name: 'bob', group: 'user' }
        });
        expect(bob.data).to.deep.equal({
          sharedConfig: { rewindSeekTime: 7, forwardSeekTime: 30 }
        });

        // 认证关闭时读取 admin 的播放器设置。
        config.auth = false;
        const anonymous = await request('GET', '/api/config/shared');
        expect(anonymous.status).to.equal(200);
        expect(anonymous.data).to.deep.equal({
          sharedConfig: { rewindSeekTime: 5, forwardSeekTime: 90 }
        });
      } finally {
        config.auth = previousAuth;
        db.knex = originalKnex;
        await database.destroy();
      }
    });
  });

  describe('password changes and resets', function () {
    it('changes the current user password after verifying the current password', async function () {
      stubGetUser();
      const calls = stubUpdateUser();

      const response = await request('PUT', '/api/credentials/password', {
        user: { name: 'alice', group: 'user' },
        body: { currentPassword: 'old-password', newPassword: 'new-password' }
      });

      expect(response.status).to.equal(200);
      expect(response.data).to.deep.equal({ message: '密码修改成功，请重新登录.' });
      expect(calls).to.have.length(1);
      expect(calls[0]).to.have.property('name', 'alice');
      expect(calls[0]).to.not.have.property('group');
      expect(calls[0].password).to.not.equal('new-password');
      expect(calls[0].password.startsWith('$scrypt$')).to.equal(true);
      expect(await verifyPassword('new-password', calls[0].password)).to.equal(true);
    });

    it('allows an administrator to change their own password', async function () {
      stubGetUser({ name: 'admin', group: 'administrator' });
      const calls = stubUpdateUser();

      const response = await request('PUT', '/api/credentials/password', {
        user: { name: 'admin', group: 'administrator' },
        body: { currentPassword: 'old-password', newPassword: 'admin-new-pass' }
      });

      expect(response.status).to.equal(200);
      expect(calls).to.have.length(1);
      expect(calls[0]).to.have.property('name', 'admin');
      expect(calls[0].password.startsWith('$scrypt$')).to.equal(true);
    });

    it('returns 422 when the current password is wrong and does not update', async function () {
      stubGetUser();
      const calls = stubUpdateUser();

      const response = await request('PUT', '/api/credentials/password', {
        user: { name: 'alice', group: 'user' },
        body: { currentPassword: 'wrong-password', newPassword: 'new-password' }
      });

      expect(response.status).to.equal(422);
      expect(response.data).to.deep.equal({ error: '当前密码不正确.' });
      expect(calls).to.have.length(0);
    });

    it('rejects a new password shorter than 5 characters', async function () {
      db.getUserWithPassword = async () => {
        throw new Error('validation should fail before reading the user');
      };
      const calls = stubUpdateUser();

      const response = await request('PUT', '/api/credentials/password', {
        user: { name: 'alice', group: 'user' },
        body: { currentPassword: 'old-password', newPassword: '1234' }
      });

      expect(response.status).to.equal(422);
      expect(calls).to.have.length(0);
    });

    it('resets another user password as an administrator and returns it once', async function () {
      const calls = stubUpdateUser();
      const admin = { name: 'admin', group: 'administrator' };

      const response = await request('POST', '/api/credentials/user/reset-password', {
        user: admin,
        body: { name: 'listener' }
      });

      expect(response.status).to.equal(200);
      expect(response.data.message).to.equal('用户 listener 的密码已重置.');
      expect(response.data.self).to.equal(false);
      expect(response.data.password).to.match(/^[A-HJ-NP-Za-kmnp-z2-9]{12}$/);
      expect(calls).to.have.length(1);
      expect(calls[0]).to.have.property('name', 'listener');
      expect(calls[0]).to.not.have.property('group');
      expect(calls[0].password.startsWith('$scrypt$')).to.equal(true);
      expect(calls[0].password).to.not.equal(response.data.password);
      expect(await verifyPassword(response.data.password, calls[0].password)).to.equal(true);
    });

    it('reports self when resetting the logged-in administrator password', async function () {
      const calls = stubUpdateUser();
      const admin = { name: 'admin', group: 'administrator' };

      const response = await request('POST', '/api/credentials/user/reset-password', {
        user: admin,
        body: { name: 'admin' }
      });

      expect(response.status).to.equal(200);
      expect(response.data.self).to.equal(true);
      expect(response.data.password).to.be.a('string').and.have.length(12);
      expect(calls).to.have.length(1);
      expect(calls[0]).to.have.property('name', 'admin');
    });

    it('forbids non-administrators from resetting passwords', async function () {
      stubUpdateUser();

      const response = await request('POST', '/api/credentials/user/reset-password', {
        user: { name: 'alice', group: 'user' },
        body: { name: 'listener' }
      });

      expect(response.status).to.equal(403);
    });

    it('returns 404 when the reset target does not exist', async function () {
      db.updateUser = async () => {
        throw db.httpError(404, '用户 ghost 不存在.');
      };

      const response = await request('POST', '/api/credentials/user/reset-password', {
        user: { name: 'admin', group: 'administrator' },
        body: { name: 'ghost' }
      });

      expect(response.status).to.equal(404);
      expect(response.data).to.deep.equal({ error: '用户 ghost 不存在.' });
    });

    it('generates 12-character passwords without confusable characters', function () {
      const generated = new Set();
      for (let i = 0; i < 50; i += 1) {
        const password = generateRandomPassword();
        expect(password).to.have.length(12);
        expect(password).to.match(/^[A-HJ-NP-Za-kmnp-z2-9]+$/);
        generated.add(password);
      }
      expect(generated.size).to.be.greaterThan(1);
    });
  });

  describe('user updates', function () {
    it('forbids non-administrators from changing user information', async function () {
      const calls = stubUpdateUser();

      const response = await request('PUT', '/api/credentials/user', {
        user: { name: 'alice', group: 'user' },
        body: { name: 'listener', group: 'administrator' }
      });

      expect(response.status).to.equal(403);
      expect(calls).to.have.length(0);
    });

    it('only updates the group and ignores a supplied newPassword', async function () {
      const calls = stubUpdateUser(changes => ({
        name: changes.name,
        group: changes.group,
        groupChanged: true,
        passwordChanged: false
      }));

      const response = await request('PUT', '/api/credentials/user', {
        user: { name: 'admin', group: 'administrator' },
        body: { name: 'listener', group: 'administrator', newPassword: 'should-not-be-used' }
      });

      expect(response.status).to.equal(200);
      expect(response.data).to.deep.equal({
        message: '用户信息修改成功.',
        self: false,
        group: 'administrator',
        groupChanged: true
      });
      expect(calls).to.have.length(1);
      expect(calls[0]).to.deep.equal({ name: 'listener', group: 'administrator' });
      expect(calls[0]).to.not.have.property('password');
    });

    it('rejects a request that only carries newPassword', async function () {
      const calls = stubUpdateUser();

      const response = await request('PUT', '/api/credentials/user', {
        user: { name: 'admin', group: 'administrator' },
        body: { name: 'listener', newPassword: 'new-password' }
      });

      expect(response.status).to.equal(422);
      expect(response.data.error).to.equal('没有需要修改的用户信息.');
      expect(calls).to.have.length(0);
    });
  });
});
