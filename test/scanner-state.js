// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const { EventEmitter } = require('events');
const scannerState = require('../state/scannerState');
const { createScannerState } = scannerState;

const createHarness = () => {
  const workers = [];
  const forkEnvironments = [];
  const sentMessages = [];
  const events = [];
  const state = createScannerState({
    fork: (modulePath, args, options) => {
      forkEnvironments.push(options.env);
      const worker = new EventEmitter();
      worker.send = message => sentMessages.push(message);
      workers.push(worker);
      return worker;
    },
    createLogFilePath: task => `/logs/${task.kind}-${task.id}.log`,
    now: () => '2026-11-29T12:00:00.000Z',
    console: { error: () => {} }
  });
  state.onEvent((event, payload) => events.push({ event, payload }));
  return { state, workers, forkEnvironments, sentMessages, events };
};

describe('scanner state', function () {
  it('rejects unknown scan kinds instead of falling back to scan', function () {
    expect(() => scannerState.startScan('unknown')).to.throw(
      '未知扫描类型: unknown'
    );
  });

  it('queues manual and automatic tasks by type while busy', function () {
    const harness = createHarness();

    expect(harness.state.startScan('scan')).to.equal('started');
    expect(harness.forkEnvironments[0]).to.include({
      KIKOERU_SCAN_WORKER: '1',
      KIKOERU_SCAN_LOG_FILE: '/logs/scan-1.log'
    });
    expect(harness.state.startScan('update', {
      type: 'automation',
      automationId: 7
    })).to.equal('queued');
    expect(harness.state.startScan('update', {
      type: 'automation',
      automationId: 8
    })).to.equal('skipped_duplicate');
    expect(harness.state.startScan('scan')).to.equal('skipped_duplicate');
    expect(harness.state.startScan('tags')).to.equal('queued');
    expect(harness.state.startScan('tags')).to.equal('skipped_duplicate');

    const queued = harness.state.getState().queue;
    expect(queued).to.have.length(2);
    expect(queued[0]).to.deep.include({
      id: 2,
      kind: 'update',
      source: {
        type: 'automation',
        automationId: 7
      },
      status: 'queued',
      queuedAt: '2026-11-29T12:00:00.000Z'
    });
    expect(queued[1]).to.deep.include({
      id: 3,
      kind: 'tags',
      source: {
        type: 'manual'
      },
      status: 'queued',
      queuedAt: '2026-11-29T12:00:00.000Z'
    });
  });

  it('starts the next queued manual task when the current task exits', function () {
    const harness = createHarness();
    harness.state.startScan('scan');
    harness.state.startScan('tags');

    harness.workers[0].emit('message', {
      event: 'SCAN_FINISHED',
      payload: {
        summary: {
          stages: [{
            stage: 'scan',
            succeeded: 1,
            skipped: 0,
            failed: 0,
            pending: 0
          }]
        }
      }
    });
    harness.workers[0].emit('exit', 0);

    expect(harness.workers).to.have.length(2);
    expect(harness.events.every(event => (
      event.event === 'SCAN_STATE'
    ))).to.equal(true);
    expect(harness.state.getState().currentTask).to.include({
      status: 'running',
      kind: 'tags'
    });
    expect(harness.state.getState().currentTask.source).to.deep.equal({
      type: 'manual'
    });
    expect(harness.state.getState().queue).to.deep.equal([]);
  });

  it('stops only the current task and continues with queued tasks', function () {
    const harness = createHarness();
    harness.state.startScan('scan');
    harness.state.startScan('update', {
      type: 'automation',
      automationId: 7
    });
    harness.state.startScan('tags', {
      type: 'automation',
      automationId: 8
    });

    expect(harness.state.killScan()).to.equal(true);
    expect(harness.sentMessages).to.deep.equal([{ exit: 1 }]);
    expect(harness.state.getState().queue).to.have.length(2);
    expect(harness.state.getState().currentTask.status).to.equal('stopping');

    harness.workers[0].emit('exit', 1);
    expect(harness.workers).to.have.length(2);
    expect(harness.state.getState().currentTask).to.include({
      status: 'running',
      kind: 'update'
    });
    expect(harness.state.getState().queue).to.have.length(1);
    expect(harness.state.getState().queue[0].kind).to.equal('tags');

    harness.workers[1].emit('message', {
      event: 'SCAN_FINISHED',
      payload: {
        summary: {
          stages: [{
            stage: 'metadata',
            succeeded: 1,
            skipped: 0,
            failed: 0,
            pending: 0
          }]
        }
      }
    });
    harness.workers[1].emit('exit', 0);

    expect(harness.workers).to.have.length(3);
    expect(harness.state.getState().currentTask).to.include({
      status: 'running',
      kind: 'tags'
    });
    expect(harness.state.getState().queue).to.deep.equal([]);
  });

  it('continues with queued tasks when stopping the worker fails', function () {
    const harness = createHarness();
    harness.state.startScan('scan');
    harness.state.startScan('tags', {
      type: 'automation',
      automationId: 7
    });

    harness.workers[0].send = () => {
      throw new Error('send failed');
    };
    harness.workers[0].kill = () => {};

    expect(harness.state.killScan()).to.equal(true);
    expect(harness.workers).to.have.length(2);
    expect(harness.state.getState().currentTask).to.include({
      status: 'running',
      kind: 'tags'
    });
    expect(harness.state.getState().queue).to.deep.equal([]);
  });
});
