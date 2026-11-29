// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const {
  SCAN_TASK_SOURCE,
  SCAN_TASK_STATUS,
  createScanTask,
  normalizeScanSource,
  startScanTask
} = require('../state/scanTask');

describe('scan task model', function () {
  it('creates a task with normalized source and defaults', function () {
    const task = createScanTask({
      id: 7,
      kind: 'tags',
      source: {
        type: SCAN_TASK_SOURCE.automation,
        automationId: 3
      },
      queuedAt: '2026-11-29T12:00:00.000Z'
    });

    expect(task).to.include({
      id: 7,
      kind: 'tags',
      status: SCAN_TASK_STATUS.queued,
      queuedAt: '2026-11-29T12:00:00.000Z'
    });
    expect(task.source).to.deep.equal({
      type: SCAN_TASK_SOURCE.automation,
      automationId: 3
    });
  });

  it('normalizes missing sources and rejects invalid metadata', function () {
    expect(normalizeScanSource()).to.deep.equal({
      type: SCAN_TASK_SOURCE.manual
    });
    expect(() => createScanTask({ kind: 'unknown' })).to.throw(
      '未知扫描类型: unknown'
    );
    expect(() => createScanTask({
      kind: 'scan',
      status: 'unknown'
    })).to.throw('未知扫描任务状态: unknown');
  });

  it('transitions a queued task into a clean running task', function () {
    const queued = createScanTask({
      id: 8,
      kind: 'update',
      source: { type: SCAN_TASK_SOURCE.manual },
      queuedAt: '2026-11-29T12:00:00.000Z',
      tasks: [{ workId: 1 }],
      results: [{ result: 'updated' }]
    });
    const running = startScanTask(
      queued,
      '2026-11-29T12:00:01.000Z'
    );

    expect(queued.tasks).to.have.length(1);
    expect(running).to.include({
      id: 8,
      kind: 'update',
      status: SCAN_TASK_STATUS.running,
      queuedAt: '2026-11-29T12:00:00.000Z',
      startedAt: '2026-11-29T12:00:01.000Z',
      finishedAt: null,
      summary: null
    });
    expect(running.tasks).to.deep.equal([]);
    expect(running.results).to.deep.equal([]);
  });

});
