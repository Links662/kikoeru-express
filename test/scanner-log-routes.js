// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const express = require('express');
const axios = require('axios');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { config } = require('../config');
const scannerRoutes = require('../routes/scanner');
const { ensureScanLogDir } = require('../logging/scanLogFiles');

describe('scanner log routes', function () {
  let server;
  let baseUrl;
  let tempDir;
  let originalAuth;
  let originalLogFolderDir;
  let originalLogUseDefaultPath;

  before(function (done) {
    originalAuth = config.auth;
    originalLogFolderDir = config.logFolderDir;
    originalLogUseDefaultPath = config.logUseDefaultPath;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kikoeru-log-routes-'));
    config.logFolderDir = tempDir;
    config.logUseDefaultPath = false;
    config.auth = false;

    const scanDir = ensureScanLogDir();
    fs.writeFileSync(
      path.join(scanDir, '20261201.log'),
      '2026-12-01 13:25:09 [INFO] 扫描开始\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(scanDir, '20261130.log'),
      '2026-12-01 14:25:09 [WARN] [RJ01731224] 存在多个文件夹.\n',
      'utf8'
    );

    const app = express();
    app.use('/api/scanner', scannerRoutes);
    server = app.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      done();
    });
  });

  after(function (done) {
    config.auth = originalAuth;
    config.logFolderDir = originalLogFolderDir;
    config.logUseDefaultPath = originalLogUseDefaultPath;
    fs.rmSync(tempDir, { recursive: true, force: true });
    server.close(done);
  });

  it('lists scan logs newest first', async function () {
    const response = await axios.get(`${baseUrl}/api/scanner/logs`);

    expect(response.data.logs.map(log => log.filename)).to.deep.equal([
      '20261201.log',
      '20261130.log'
    ]);
    expect(response.data.logs[0].date).to.equal('2026-12-01');
    expect(response.data.logs[0]).to.have.keys('filename', 'date', 'size', 'updated_at');
    expect(Number.isFinite(Date.parse(response.data.logs[0].updated_at))).to.equal(true);
  });

  it('returns one scan log as plain text without a download header', async function () {
    const response = await axios.get(
      `${baseUrl}/api/scanner/logs/20261201.log`,
      { responseType: 'text' }
    );

    expect(response.headers['content-type']).to.include('text/plain');
    expect(response.headers['content-disposition']).to.equal(undefined);
    expect(response.data).to.include('[INFO] 扫描开始');
  });

  it('rejects paths that are not generated scan log names', async function () {
    let response;
    try {
      await axios.get(`${baseUrl}/api/scanner/logs/not-a-log.txt`);
    } catch (err) {
      response = err.response;
    }

    expect(response.status).to.equal(400);
  });
});
