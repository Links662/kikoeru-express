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

  it('deduplicates busy tasks and promotes queued jobs in order on exit', function () {
    const { state, workers, forkEnvironments, events } = createHarness();
    const automation = { type: 'automation', automationId: 7 };
    expect(state.startScan('scan')).to.equal('started');
    expect(forkEnvironments[0]).to.include({
      KIKOERU_SCAN_WORKER: '1', KIKOERU_SCAN_LOG_FILE: '/logs/scan-1.log'
    });
    expect(state.startScan('update', automation)).to.equal('queued');
    expect(state.startScan('update', { ...automation, automationId: 8 })).to.equal('skipped_duplicate');
    expect(state.startScan('scan')).to.equal('skipped_duplicate');
    expect(state.startScan('tags')).to.equal('queued');
    expect(state.startScan('tags')).to.equal('skipped_duplicate');
    expect(workers).to.have.length(1);
    const { queue } = state.getState();
    expect(queue).to.have.length(2);
    const waiting = { status: 'queued', queuedAt: '2026-11-29T12:00:00.000Z' };
    expect(queue[0]).to.deep.include({ ...waiting, id: 2, kind: 'update', source: automation });
    expect(queue[1]).to.deep.include({ ...waiting, id: 3, kind: 'tags', source: { type: 'manual' } });

    const complete = (worker, names) => {
      const stages = names.map(stage => ({ stage, succeeded: 1, skipped: 0, failed: 0, pending: 0 }));
      worker.emit('message', { event: 'SCAN_FINISHED', payload: { summary: { stages } } });
      worker.emit('exit', 0);
    };
    complete(workers[0], ['scan']);
    expect(workers).to.have.length(2);
    expect(state.getState().currentTask).to.deep.include({ status: 'running', kind: 'update', source: automation });
    complete(workers[1], ['metadata', 'subtitle', 'cover']);
    expect(workers).to.have.length(3);
    expect(state.getState().currentTask).to.deep.include({ status: 'running', kind: 'tags', source: { type: 'manual' } });
    expect(state.getState().queue).to.deep.equal([]);
    expect(events.every(event => event.event === 'SCAN_STATE')).to.equal(true);
  });

  it('converts nested worker fields only at the public broadcast boundary', function () {
    const { state, workers, events } = createHarness();
    const publicStates = [];
    state.onPublicState(snapshot => publicStates.push(snapshot));
    const source = { type: 'automation', automationId: 7 };
    state.startScan('tags', source);
    state.startScan('scan', { type: 'manual' });
    const log = { id: 1, type: 'entry', level: 'error', timestamp: 0, workId: 42, message: 'workId: remain text' };
    const work = { workId: 42, result: 'failed', logs: [log] };
    const results = [{ workId: 42, result: 'failed', count: 1, log }];
    workers[0].emit('message', {
      event: 'SCAN_INIT_STATE',
      payload: { tasks: [], failedTasks: [work], completedTasks: [], mainLogs: [log], results }
    });
    workers[0].emit('message', {
      event: 'SCAN_FINISHED',
      payload: { summary: { stages: [{ stage: 'tagTranslations', succeeded: 0, skipped: 0, failed: 1, pending: 0 }] } }
    });

    const dto = publicStates.at(-1);
    const snapshot = state.getPublicState();
    expect(dto).to.deep.equal(snapshot);
    expect(dto).not.to.have.property('currentTask');
    expect(dto.queue[0].source).to.deep.equal({ type: 'manual' });
    expect(dto.current_task).to.include({
      queued_at: '2026-11-29T12:00:00.000Z', started_at: '2026-11-29T12:00:00.000Z', finished_at: '2026-11-29T12:00:00.000Z'
    });
    expect(dto.current_task.source).to.deep.equal({ type: 'automation', automation_id: 7 });
    const { workId, ...logFields } = log;
    const logDto = { ...logFields, work_id: workId };
    expect(dto.current_task.failed_tasks).to.deep.equal([{ work_id: 42, result: 'failed', logs: [logDto] }]);
    expect(dto.current_task.main_logs).to.deep.equal([logDto]);
    expect(dto.current_task.results).to.deep.equal([{ work_id: 42, result: 'failed', count: 1, log: logDto }]);
    expect(dto.current_task.summary.stages[0].stage).to.equal('tag_translations');
    const domainTask = events.at(-1).payload.currentTask;
    expect(domainTask.source).to.deep.equal(source);
    expect(domainTask.failedTasks).to.deep.equal([work]);
    expect(domainTask.summary.stages[0].stage).to.equal('tagTranslations');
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
