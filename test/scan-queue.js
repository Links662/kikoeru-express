// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const {
  SCAN_TASK_STATUS,
  createScanTask
} = require('../state/scanTask');
const {
  appendWaitingTask,
  applyCurrentTaskEvent,
  createScanQueueState,
  getCurrentTask,
  getScanState,
  promoteNextTask,
  replaceCurrentTask,
  stopCurrentTask,
  terminateCurrentTask
} = require('../state/scanQueue');

const createTask = (id, kind, source = { type: 'manual' }) => (
  createScanTask({
    id,
    kind,
    source,
    queuedAt: '2026-11-29T12:00:00.000Z'
  })
);

const createSummary = stage => ({
  stages: [{
    stage,
    succeeded: 1,
    skipped: 0,
    failed: 0,
    pending: 0
  }]
});

describe('scan queue', function () {
  it('reduces worker progress only into the queue head', function () {
    let queue = replaceCurrentTask(
      createScanQueueState(),
      createTask(1, 'scan')
    );
    queue = appendWaitingTask(queue, createTask(2, 'update'));
    const revision = queue.revision;

    queue = applyCurrentTaskEvent(queue, 'SCAN_TASKS', {
      tasks: [{ workId: 1731224 }]
    });
    queue = applyCurrentTaskEvent(queue, 'SCAN_MAIN_LOGS', {
      mainLogs: [
        { type: 'entry', message: '准备中' },
        { type: 'section', message: '处理音声作品' }
      ]
    });

    expect(queue.revision).to.equal(revision + 2);
    expect(queue.tasks[0].tasks).to.have.length(1);
    expect(queue.tasks[0].phase).to.equal('处理音声作品');
    expect(queue.tasks[1].tasks).to.deep.equal([]);
  });

  it('retains completed work logs on the queue head', function () {
    let queue = replaceCurrentTask(
      createScanQueueState(),
      createTask(1, 'scan')
    );
    const completedTasks = [{
      workId: 1731224,
      result: 'updated',
      logs: [{ id: 1, message: '更新完成' }]
    }];

    queue = applyCurrentTaskEvent(queue, 'SCAN_COMPLETED_TASKS', {
      completedTasks
    });

    expect(queue.tasks[0].completedTasks).to.deep.equal(completedTasks);
  });

  it('promotes the next waiting task when the head completes', function () {
    let queue = replaceCurrentTask(
      createScanQueueState(),
      createTask(1, 'scan')
    );
    queue = appendWaitingTask(queue, createTask(2, 'tags'));
    queue = applyCurrentTaskEvent(
      queue,
      'SCAN_FINISHED',
      { summary: createSummary('scan') },
      () => '2026-11-29T12:10:00.000Z'
    );

    const promoted = promoteNextTask(
      queue,
      '2026-11-29T12:10:01.000Z'
    );

    expect(promoted.task).to.include({
      id: 2,
      status: SCAN_TASK_STATUS.running,
      startedAt: '2026-11-29T12:10:01.000Z'
    });
    expect(promoted.queue.tasks).to.have.length(1);
    expect(getScanState(promoted.queue).currentTask.id).to.equal(2);
  });

  it('keeps the terminal head when there is no waiting task', function () {
    let queue = replaceCurrentTask(
      createScanQueueState(),
      createTask(1, 'scan')
    );
    queue = applyCurrentTaskEvent(queue, 'SCAN_FINISHED', {
      summary: createSummary('scan')
    });

    const promoted = promoteNextTask(queue);
    expect(promoted.task).to.equal(null);
    expect(getCurrentTask(promoted.queue).status).to.equal(
      SCAN_TASK_STATUS.finished
    );
    expect(getCurrentTask(promoted.queue).summary.stages[0].stage).to.equal(
      'scan'
    );
  });

  it('stops only the head and keeps waiting tasks', function () {
    let queue = replaceCurrentTask(
      createScanQueueState(),
      createTask(1, 'scan')
    );
    queue = appendWaitingTask(queue, createTask(2, 'update'));
    queue = appendWaitingTask(queue, createTask(3, 'tags'));
    queue = stopCurrentTask(queue);

    expect(queue.tasks).to.have.length(3);
    expect(queue.tasks[0].status).to.equal(SCAN_TASK_STATUS.stopping);
    expect(queue.tasks[1].status).to.equal(SCAN_TASK_STATUS.queued);
    expect(queue.tasks[2].status).to.equal(SCAN_TASK_STATUS.queued);

    queue = terminateCurrentTask(queue, '2026-11-29T12:20:00.000Z');
    expect(queue.tasks[0]).to.include({
      status: SCAN_TASK_STATUS.terminated,
      finishedAt: '2026-11-29T12:20:00.000Z'
    });
    expect(queue.tasks).to.have.length(3);

    const promoted = promoteNextTask(
      queue,
      '2026-11-29T12:20:01.000Z'
    );
    expect(promoted.task).to.include({
      id: 2,
      status: SCAN_TASK_STATUS.running
    });
    expect(getScanState(promoted.queue).queue).to.have.length(1);
    expect(getScanState(promoted.queue).queue[0]).to.include({
      id: 3,
      status: SCAN_TASK_STATUS.queued
    });
  });

  it('calculates counters from the queue head', function () {
    const queue = {
      revision: 1,
      tasks: [{
        ...createTask(1, 'scan'),
        tasks: [{ workId: 1 }],
        results: [
          { result: 'updated' },
          { result: 'failed' },
          { result: 'skipped' },
          { result: 'blocked' }
        ]
      }]
    };

    expect(getScanState(queue).counters).to.deep.equal({
      completed: 4,
      running: 1,
      failed: 1,
      skipped: 1,
      blocked: 1,
      total: null
    });
  });
});
