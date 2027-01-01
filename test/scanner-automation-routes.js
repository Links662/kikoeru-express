// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const express = require('express');
const axios = require('axios');
const { config } = require('../config');
const scannerRoutes = require('../routes/scanner');

describe('scanner automation routes', function () {
  let server;
  let baseUrl;
  let originalAuth;

  before(function (done) {
    originalAuth = config.auth;
    config.auth = false;
    const app = express();
    app.use(express.json());
    app.use('/api/scanner', scannerRoutes);
    server = app.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      done();
    });
  });

  after(function (done) {
    config.auth = originalAuth;
    server.close(done);
  });

  const submit = type => axios.post(`${baseUrl}/api/scanner/automations`, {
    type, cronExpression: '0 3 * * *', enabled: true
  }, { validateStatus: status => status < 500 });

  it('rejects retired subtitle and cover task types', async function () {
    for (const type of ['subtitles', 'covers']) {
      const response = await submit(type);
      expect(response.status).to.equal(400);
      expect(response.data.errors[0].msg).to.include('scan, update, tags');
    }
  });

  it('requires administrator access when authentication is enabled', async function () {
    config.auth = true;
    try {
      expect((await submit('scan')).status).to.equal(403);
    } finally {
      config.auth = false;
    }
  });
});
