// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const express = require('express');
const axios = require('axios');
const { config } = require('../config');
const db = require('../database/db');
const scheduler = require('../state/scanScheduler');
const scannerState = require('../state/scannerState');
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
    type, cron_expression: '0 3 * * *', enabled: true
  }, { validateStatus: status => status < 500 });

  it('rejects retired subtitle and cover task types', async function () {
    for (const type of ['subtitles', 'covers']) {
      const response = await submit(type);
      expect(response.status).to.equal(400);
      expect(response.data.errors[0].msg).to.include('scan, update, tags');
    }
  });

  it('serializes list and write responses and passes only domain fields to persistence', async function () {
    const url = `${baseUrl}/api/scanner/automations`;
    const options = { validateStatus: status => status < 500 };
    const originalCreate = db.createScanAutomation;
    const originalUpdate = db.updateScanAutomation;
    const originalRefresh = scheduler.refresh;
    const originalList = scheduler.list;
    const writes = [];
    const automation = {
      id: 1, type: 'scan', cronExpression: '0 3 * * *', enabled: true,
      lastTriggeredAt: null, lastTriggerStatus: null, createdAt: '2026-11-29T12:00:00Z', updatedAt: null
    };
    const dto = {
      id: 1, type: 'scan', cron_expression: '0 3 * * *', enabled: true,
      last_triggered_at: null, last_trigger_status: null, created_at: '2026-11-29T12:00:00Z', updated_at: null
    };
    db.createScanAutomation = async changes => {
      writes.push(changes);
      return { ...automation, ...changes };
    };
    db.updateScanAutomation = async (id, changes) => {
      writes.push({ id, ...changes });
      return { ...automation, ...changes };
    };
    scheduler.refresh = async () => {};
    scheduler.list = async () => [{
      ...automation, nextRunAt: '2026-11-30T03:00:00Z', nextRunLabel: '03:00', lastTriggeredLabel: null, scheduleError: null
    }];
    try {
      expect((await axios.post(url, { type: 'scan', cronExpression: '0 3 * * *' }, options)).status).to.equal(400);
      expect((await axios.put(`${url}/1`, { enabled: false, cronExpression: '0 4 * * *' }, options)).status).to.equal(400);
      const created = await axios.post(url, { type: 'scan', cron_expression: '0 3 * * *' }, options);
      expect(created.status).to.equal(201);
      expect(created.data.automation).to.deep.equal(dto);
      const updated = await axios.put(`${url}/1`, { cron_expression: '0 4 * * *', enabled: false }, options);
      expect(updated.data.automation).to.deep.equal({ ...dto, cron_expression: '0 4 * * *', enabled: false });
      expect(writes).to.deep.equal([
        { type: 'scan', cronExpression: '0 3 * * *', enabled: true },
        { id: 1, cronExpression: '0 4 * * *', enabled: false }
      ]);
      const listed = await axios.get(url);
      expect(listed.data).to.deep.equal({ automations: [{
        ...dto, next_run_at: '2026-11-30T03:00:00Z', next_run_label: '03:00', last_triggered_label: null, schedule_error: null
      }] });
    } finally {
      db.createScanAutomation = originalCreate;
      db.updateScanAutomation = originalUpdate;
      scheduler.refresh = originalRefresh;
      scheduler.list = originalList;
    }
  });

  it('uses the same public snapshot for REST polling', async function () {
    const response = await axios.get(`${baseUrl}/api/scanner/state`);
    expect(response.data).to.deep.equal(scannerState.getPublicState());
    expect(response.data).to.have.property('current_task', null);
    expect(response.data).not.to.have.property('currentTask');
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
