// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const {
  createScanWorkerRunner
} = require('../filesystem/scanner/operationRunner');
const {
  createScanStageResult,
  createScanTaskSummary
} = require('../filesystem/scanner/contracts');

const summary = createScanTaskSummary([
  createScanStageResult('scan', { succeeded: 1, skipped: 0, failed: 0, pending: 0 })
]);

const createHarness = (overrides = {}) => {
  const calls = [];
  const errors = [];
  const runner = createScanWorkerRunner({
    database: { knex: { destroy: async () => calls.push('destroy') } },
    loadSettings: async () => calls.push('load-settings'),
    assertWorker: () => calls.push('assert-worker'),
    finish: result => calls.push(['finish', result]),
    main: message => calls.push(['main', message]),
    close: async () => calls.push('close'),
    exit: code => calls.push(['exit', code]),
    output: { error: (...args) => errors.push(args) },
    ...overrides
  });
  return { runner, calls, errors };
};

describe('scan operation runner', function () {
  it('loads settings, runs the operation, closes the database and exits', async function () {
    const { runner, calls } = createHarness();
    const code = await runner('scan', async () => {
      calls.push('operation');
      return summary;
    });
    expect(code).to.equal(0);
    expect(calls).to.deep.equal([
      'assert-worker', 'load-settings', 'operation', ['finish', summary], 'close', 'destroy', ['exit', 0]
    ]);
  });

  it('does not touch the database when worker validation fails', async function () {
    const { runner, calls } = createHarness({
      assertWorker: () => { throw new Error('worker 只能由扫描子系统启动'); }
    });
    const code = await runner('scan', async () => calls.push('operation'));
    expect(code).to.equal(1);
    expect(calls).to.deep.equal([
      ['main', '执行结果'], ['main', '本地扫描失败: worker 只能由扫描子系统启动'], 'close', ['exit', 1]
    ]);
  });

  it('reports a failed operation and releases resources', async function () {
    const { runner, errors, calls } = createHarness();
    const failure = new Error('扫描失败');
    expect(await runner('scan', async () => { throw failure; })).to.equal(1);
    expect(errors).to.deep.equal([['[本地扫描] 执行异常:', failure]]);
    expect(calls).to.deep.equal([
      'assert-worker', 'load-settings', ['main', '执行结果'], ['main', '本地扫描失败: 扫描失败'],
      'close', 'destroy', ['exit', 1]
    ]);
  });

  it('rejects a summary that does not match the scan kind', async function () {
    const { runner, errors, calls } = createHarness();
    expect(await runner('tags', async () => summary)).to.equal(1);
    expect(errors[0][1]).to.be.instanceOf(TypeError);
    expect(calls).to.deep.equal([
      'assert-worker', 'load-settings', ['main', '执行结果'],
      ['main', '标签同步失败: tags 扫描必须返回 2 个阶段结果.'], 'close', 'destroy', ['exit', 1]
    ]);
  });
});
