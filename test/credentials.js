// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const express = require('express');

const { config } = require('../config');
const db = require('../database/db');
const credentialsRoutes = require('../routes/credentials');
const {
  hashPassword,
  verifyPassword,
  generateRandomPassword
} = require('../auth/password');

const encodeUser = user => encodeURIComponent(JSON.stringify(user));

describe('credential routes', function () {
  this.timeout(30000);

  let server;
  let baseUrl;
  let originalAuth;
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

    server = await new Promise((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async function () {
    config.auth = originalAuth;
    db.updateUser = originalUpdateUser;
    db.getUserWithPassword = originalGetUserWithPassword;
    await new Promise(resolve => server.close(resolve));
  });

  afterEach(function () {
    config.auth = true;
    db.updateUser = originalUpdateUser;
    db.getUserWithPassword = originalGetUserWithPassword;
  });

  describe('removed personal settings endpoints', function () {
    it('no longer exposes GET/PUT /api/credentials/settings', async function () {
      const alice = { name: 'alice', group: 'user' };

      const get = await request('GET', '/api/credentials/settings', { user: alice });
      expect(get.status).to.equal(404);

      const put = await request('PUT', '/api/credentials/settings', {
        user: alice,
        body: { settings: { pageSize: 24 } }
      });
      expect(put.status).to.equal(404);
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
