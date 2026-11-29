// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const express = require('express');
const jwt = require('jsonwebtoken');

const { config } = require('../config');
const { signToken } = require('../auth/utils');
const mountApi = require('../api');

describe('authentication token', function () {
  it('uses the configured expiry when signing a login token', function () {
    const token = signToken({
      name: 'admin',
      group: 'administrator'
    });
    const payload = jwt.decode(token);

    expect(payload.exp - payload.iat).to.equal(config.expiresIn);
  });

  it('rejects a signed token that has no user name', async function () {
    const previousAuth = config.auth;
    config.auth = true;

    const app = express();
    mountApi(app);
    const server = await new Promise((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });

    try {
      const response = await fetch(
        `http://127.0.0.1:${server.address().port}/api/config/shared`,
        {
          headers: {
            authorization: `Bearer ${signToken({})}`
          }
        }
      );

      expect(response.status).to.equal(401);
      expect(await response.json()).to.include({
        error: '登录凭证缺少用户信息，请重新登录'
      });
    } finally {
      config.auth = previousAuth;
      await new Promise(resolve => server.close(resolve));
    }
  });
});
