// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const { createScanScheduler } = require('../state/scanScheduler');

const createHarness = (startScanResult = 'started', options = {}) => {
  let current = new Date('2026-11-28T00:00:00.000Z');
  let timerId = 0;
  const scheduled = [];
  const scannerCalls = [];
  const triggerUpdates = [];
  const errors = [];
  let scannerEventHandler = null;

  const database = {
    getScanAutomations: async () => ([{
      id: 7,
      type: 'update',
      cronExpression: '0 3 * * *',
      enabled: true,
      lastTriggeredAt: null,
      lastTriggerStatus: null
    }]),
    updateScanAutomationTrigger: async (id, update) => {
      triggerUpdates.push({ id, ...update });
      return 1;
    }
  };
  const scanner = {
    startScan: (kind, source) => {
      scannerCalls.push({ kind, source });
      if (options.startScanError) throw options.startScanError;
      return startScanResult;
    },
    onEvent: handler => {
      scannerEventHandler = handler;
    }
  };
  const scheduler = createScanScheduler({
    database,
    scanner,
    timezone: 'Asia/Shanghai',
    now: () => new Date(current),
    setTimeout: (callback, delay) => {
      timerId += 1;
      scheduled.push({ id: timerId, callback, delay });
      return timerId;
    },
    clearTimeout: () => {},
    output: {
      error: (...args) => errors.push(args)
    }
  });

  return {
    scheduler,
    scheduled,
    scannerCalls,
    triggerUpdates,
    errors,
    emitScanState: state => scannerEventHandler('SCAN_STATE', state),
    advanceTo: value => {
      current = new Date(value);
    }
  };
};

describe('scan scheduler', function () {
  it('starts the configured scan operation and schedules its next run', async function () {
    const harness = createHarness('started');
    await harness.scheduler.start();

    expect(harness.scheduled[0].delay).to.equal(19 * 60 * 60 * 1000);
    expect((await harness.scheduler.list())[0].nextRunLabel).to.include('03:00:00');
    harness.advanceTo('2026-11-28T19:00:00.000Z');
    await harness.scheduled[0].callback();

    expect(harness.scannerCalls).to.deep.equal([{
      kind: 'update',
      source: {
        type: 'automation',
        automationId: 7
      }
    }]);
    expect(harness.triggerUpdates[0]).to.include({
      id: 7,
      status: 'started',
      triggeredAt: '2026-11-28T19:00:00.000Z'
    });
    expect(harness.scheduled[1].delay).to.equal(24 * 60 * 60 * 1000);
    harness.scheduler.stop();
  });

  it('records a queued trigger when another scan is running', async function () {
    const harness = createHarness('queued');
    await harness.scheduler.start();
    harness.advanceTo('2026-11-28T19:00:00.000Z');
    await harness.scheduled[0].callback();

    expect(harness.triggerUpdates[0].status).to.equal('queued');
    harness.scheduler.stop();
  });

  it('records the terminal status when a queued automation finishes', async function () {
    const harness = createHarness('queued');
    await harness.scheduler.start();
    harness.advanceTo('2026-11-28T19:00:00.000Z');
    await harness.scheduled[0].callback();

    await harness.emitScanState({
      currentTask: {
        id: 2,
        kind: 'scan',
        source: {
          type: 'automation',
          automationId: 7
        },
        status: 'finished',
        queuedAt: '2026-11-28T19:00:00.000Z',
        finishedAt: '2026-11-28T19:30:00.000Z'
      },
      queue: []
    });

    expect(harness.triggerUpdates[1]).to.deep.equal({
      id: 7,
      status: 'finished',
      triggeredAt: '2026-11-28T19:00:00.000Z'
    });
    harness.scheduler.stop();
  });

  it('records a duplicate queue trigger as skipped', async function () {
    const harness = createHarness('skipped_duplicate');
    await harness.scheduler.start();
    harness.advanceTo('2026-11-28T19:00:00.000Z');
    await harness.scheduled[0].callback();

    expect(harness.triggerUpdates[0].status).to.equal('skipped_duplicate');
    harness.scheduler.stop();
  });

  it('includes automation type, cron and id in error logs', async function () {
    const failure = new Error('启动失败');
    const harness = createHarness('started', { startScanError: failure });
    await harness.scheduler.start();
    harness.advanceTo('2026-11-28T19:00:00.000Z');

    await harness.scheduled[0].callback();

    expect(harness.errors[0]).to.deep.equal([
      '自动化 #7（作品刷新，0 3 * * *）启动失败:',
      failure
    ]);
    harness.scheduler.stop();
  });
});
