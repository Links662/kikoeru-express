const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { config } = require('../config');
const { signToken } = require('../auth/utils');
const mountApi = require('../api');

describe('authentication token', function () {
  it('uses the configured expiry when signing a login token', function () {
    const { exp, iat } = jwt.decode(signToken({ name: 'admin', group: 'administrator' }));
    assert.equal(exp - iat, config.expiresIn);
  });

  it('rejects a signed token without a username', async function () {
    const previousAuth = config.auth;
    let server;
    try {
      config.auth = true;
      const app = express();
      mountApi(app);
      server = app.listen(0, '127.0.0.1');
      await require('node:events').once(server, 'listening');
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/config/shared`, {
        headers: { authorization: `Bearer ${signToken({})}` }
      });
      assert.equal(response.status, 401);
      assert.equal((await response.json()).error, '登录凭证缺少用户信息，请重新登录');
    } finally {
      config.auth = previousAuth;
      if (server) await new Promise(resolve => server.close(resolve));
    }
  });
});
