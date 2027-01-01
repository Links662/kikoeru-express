const assert = require('node:assert/strict');
const express = require('express');
const { config } = require('../config');
const db = require('../database/db');
const credentials = require('../routes/credentials');
const { hashPassword, verifyPassword } = require('../auth/password');

describe('credential routes', function () {
  this.timeout(30000);
  const alice = { name: 'alice', group: 'user' };
  const admin = { name: 'admin', group: 'administrator' };
  const currentPassword = 'old-password';
  const newPassword = 'new-password';
  const valid = { current_password: currentPassword, new_password: newPassword };
  const writes = [];
  let server, originalAuth, originalDb, storedHash;

  before(async function () {
    originalAuth = config.auth;
    originalDb = { updateUser: db.updateUser, getUserWithPassword: db.getUserWithPassword };
    storedHash = await hashPassword(currentPassword);
    config.auth = true;
    const app = express();
    app.use(express.json());
    app.use('/api/credentials', (req, res, next) => {
      req.user = req.get('x-test-user') === admin.name ? admin : alice;
      next();
    }, credentials);
    server = app.listen(0, '127.0.0.1');
    await require('node:events').once(server, 'listening');
  });

  beforeEach(function () {
    writes.length = 0;
    db.getUserWithPassword = async name => {
      const user = [alice, admin].find(account => account.name === name);
      return user && { ...user, password: storedHash, disabled: 0 };
    };
    db.updateUser = async changes => {
      if (changes.name === 'ghost') throw db.httpError(404, '用户 ghost 不存在.');
      writes.push(changes);
      return { name: changes.name, group: changes.group, groupChanged: changes.group !== undefined };
    };
  });

  after(async function () {
    config.auth = originalAuth;
    Object.assign(db, originalDb);
    if (server) await new Promise(resolve => server.close(resolve));
  });

  const request = async (user, method, path, body, status) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/credentials/${path}`, {
      method, body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'x-test-user': user.name }
    });
    assert.equal(response.status, status, `${user.name}: ${method} ${path}`);
    return response;
  };

  const checkPasswordWrite = async (name, plaintext) => {
    assert.equal(writes.length, 1);
    const { password, ...fields } = writes.pop();
    assert.deepEqual(fields, { name });
    assert.match(password, /^\$scrypt\$/);
    assert.equal(await verifyPassword(plaintext, password), true);
  };

  it('does not expose removed personal settings endpoints', async function () {
    await request(alice, 'GET', 'settings', undefined, 404);
    await request(alice, 'PUT', 'settings', { settings: { pageSize: 24 } }, 404);
  });

  it('changes only the authenticated account password for either role', async function () {
    for (const user of [alice, admin]) {
      const response = await request(user, 'PUT', 'password', valid, 200);
      assert.deepEqual(await response.json(), { message: '密码修改成功，请重新登录.' });
      await checkPasswordWrite(user.name, newPassword);
    }
  });

  it('rejects incorrect credentials and validates short passwords before reading accounts', async function () {
    const wrong = await request(alice, 'PUT', 'password', { ...valid, current_password: 'wrong-password' }, 422);
    assert.deepEqual(await wrong.json(), { error: '当前密码不正确.' });
    db.getUserWithPassword = async () => assert.fail('unexpected account lookup');
    await request(alice, 'PUT', 'password', { ...valid, new_password: '1234' }, 422);
    await request(alice, 'PUT', 'password', { currentPassword, newPassword }, 422);
    assert.equal(writes.length, 0);
  });

  it('generates distinct non-cacheable reset passwords for others and self', async function () {
    const passwords = new Set();
    for (const name of ['listener', admin.name]) {
      const response = await request(admin, 'POST', 'user/reset-password', { name }, 200);
      const data = await response.json();
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(data.message, `用户 ${name} 的密码已重置.`);
      assert.equal(data.self, name === admin.name);
      assert.match(data.password, /^[A-HJ-NP-Za-kmnp-z2-9]{12}$/);
      await checkPasswordWrite(name, data.password);
      passwords.add(data.password);
    }
    assert.equal(passwords.size, 2);
  });

  it('prevents non-admin resets and privilege changes without writing', async function () {
    await request(alice, 'POST', 'user/reset-password', { name: 'listener' }, 403);
    await request(alice, 'PUT', 'user', { name: 'listener', group: 'administrator' }, 403);
    assert.equal(writes.length, 0);
  });

  it('does not return a reset password for a missing account', async function () {
    const response = await request(admin, 'POST', 'user/reset-password', { name: 'ghost' }, 404);
    assert.deepEqual(await response.json(), { error: '用户 ghost 不存在.' });
  });

  it('allows group changes but never sets a password through PUT /user', async function () {
    const body = { name: 'listener', new_password: 'should-not-be-used' };
    const rejected = await request(admin, 'PUT', 'user', body, 422);
    assert.equal((await rejected.json()).error, '没有需要修改的用户信息.');
    const response = await request(admin, 'PUT', 'user', { ...body, group: 'administrator' }, 200);
    assert.deepEqual(await response.json(), {
      message: '用户信息修改成功.', self: false, group: 'administrator', group_changed: true
    });
    assert.deepEqual(writes, [{ name: 'listener', group: 'administrator' }]);
  });
});
