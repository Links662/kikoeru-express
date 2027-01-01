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
  it('starts a queued automation with clean progress and its original identity', function () {
    const identity = {
      id: 7, kind: 'tags', queuedAt: '2026-11-29T12:00:00.000Z',
      source: { type: SCAN_TASK_SOURCE.automation, automationId: 3 }
    };
    const queued = createScanTask({ ...identity, tasks: [{ workId: 1 }], results: [{ result: 'updated' }] });
    expect(queued).to.deep.include({ ...identity, status: SCAN_TASK_STATUS.queued });

    const startedAt = '2026-11-29T12:00:01.000Z';
    const running = startScanTask(queued, startedAt);
    expect(queued.tasks).to.have.length(1);
    expect(running).to.deep.include({
      ...identity, status: SCAN_TASK_STATUS.running, startedAt,
      finishedAt: null, summary: null, tasks: [], results: []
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
});
