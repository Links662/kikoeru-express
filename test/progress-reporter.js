// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const {
  createProgressReporter
} = require('../filesystem/scanner/progressReporter');
const {
  createScanStageResult,
  createScanTaskSummary
} = require('../filesystem/scanner/contracts');

const createHarness = () => {
  const events = [];
  const consoleLines = [];
  const output = {
    log: message => consoleLines.push({ level: 'log', message }),
    warn: message => consoleLines.push({ level: 'warn', message }),
    error: message => consoleLines.push({ level: 'error', message })
  };
  const reporter = createProgressReporter({
    send: payload => events.push(payload),
    output
  });

  return {
    events,
    consoleLines,
    reporter
  };
};

const scanSummary = succeeded => createScanTaskSummary([
  createScanStageResult('scan', { succeeded, skipped: 0, failed: 0, pending: 0 })
]);

describe('scan progress reporter', function () {
  it('moves a failed task into failed tasks when it finishes', function () {
    const { events, reporter } = createHarness();

    reporter.startTask(1731224);
    reporter.finishTask(1731224, 'failed');

    expect(events.map(item => item.event)).to.deep.equal([
      'SCAN_TASKS',
      'SCAN_FAILED_TASKS'
    ]);
    const failedEvent = events.at(-1);
    expect(failedEvent.payload.failedTasks[0]).to.include({
      workId: 1731224,
      result: 'failed'
    });
  });

  it('creates a task on first progress and retains its logs after completion', function () {
    const { events, reporter } = createHarness();

    reporter.forWork(1731224).progress('处理进度更新');

    const taskEvent = events.at(-1);
    expect(taskEvent.event).to.equal('SCAN_TASKS');
    const message = taskEvent.payload.tasks[0].logs[0].message;
    expect(message).to.equal('[RJ01731224] 处理进度更新');
    reporter.finishTask(1731224, 'updated');
    const completedEvent = events.at(-1);
    expect(completedEvent.event).to.equal('SCAN_COMPLETED_TASKS');
    expect(completedEvent.payload.completedTasks[0]).to.include({
      workId: 1731224,
      result: 'updated'
    });
    expect(completedEvent.payload.completedTasks[0].logs[0].message)
      .to.equal(message);
  });

  it('formats default and custom results with a single work label', function () {
    const { events, reporter } = createHarness();

    reporter.recordResult(1731224, 'updated', 3);

    const resultEvent = events.at(-1);
    expect(resultEvent.event).to.equal('SCAN_RESULTS');
    expect(resultEvent.payload.results[0]).to.include({
      workId: 1731224,
      result: 'updated',
      count: 3
    });
    expect(resultEvent.payload.results[0].log).to.include({
      level: 'success',
      type: 'entry',
      workId: 1731224,
      message: '[RJ01731224] 更新成功'
    });

    reporter.recordResult(1731224, 'failed', 1, '扫描中文字幕失败: 模拟错误');
    expect(events.at(-1).payload.results.at(-1).log.message)
      .to.equal('[RJ01731224] 扫描中文字幕失败: 模拟错误');
  });

  it('keeps console-only logs out of the web timeline', function () {
    const { events, reporter } = createHarness();

    reporter.forWork(1731224).console('中文字幕状态已更新.', {
      level: 'success',
      type: 'entry'
    });

    expect(events).to.deep.equal([]);
  });

  it('adds the result section and summary to the main log timeline', function () {
    const { events, consoleLines, reporter } = createHarness();
    const summary = scanSummary(1);

    reporter.finish(summary);

    expect(events.map(event => event.event)).to.deep.equal([
      'SCAN_MAIN_LOGS',
      'SCAN_MAIN_LOGS',
      'SCAN_FINISHED'
    ]);
    expect(events[1].payload.mainLogs).to.have.length(2);
    expect(events[1].payload.mainLogs[0]).to.include({
      type: 'section',
      message: '执行结果'
    });
    expect(events[1].payload.mainLogs.at(-1)).to.include({
      type: 'summary',
      level: 'success',
      message: '本地扫描: 新增 1'
    });
    expect(events[2]).to.deep.equal({
      event: 'SCAN_FINISHED',
      payload: { summary }
    });
    expect(consoleLines.at(-2).message).to.equal('▶ 执行结果');
    expect(consoleLines.at(-1).level).to.equal('log');
    expect(consoleLines.at(-1).message).to.include(
      '本地扫描: 新增 1'
    );
    expect(consoleLines.at(-1).message).to.not.include('跳过 0');
    expect(consoleLines.at(-1).message).to.not.include('失败 0');
    expect(consoleLines.at(-1).message).to.not.include('暂停 0');
  });

  it('reports no changes without listing zero counters', function () {
    const { consoleLines, reporter } = createHarness();
    const summary = scanSummary(0);

    reporter.finish(summary);

    expect(consoleLines.at(-1).message).to.include('本地扫描: 无变化');
  });

  it('emits the complete state requested by a new page', function () {
    const { events, reporter } = createHarness();

    reporter.startTask(1731224);
    reporter.main('处理音声作品', { type: 'section' });
    reporter.recordResult(1731224, 'updated', 1);
    reporter.initState();

    const initEvent = events.at(-1);
    expect(initEvent.event).to.equal('SCAN_INIT_STATE');
    expect(Object.keys(initEvent.payload).sort()).to.deep.equal([
      'completedTasks',
      'failedTasks',
      'mainLogs',
      'results',
      'tasks'
    ]);
    expect(initEvent.payload.tasks).to.have.length(1);
    expect(initEvent.payload.results).to.have.length(1);
  });
});
