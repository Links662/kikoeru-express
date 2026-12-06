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

const createSummary = kind => {
  const stages = kind === 'update'
    ? [
        createScanStageResult('metadata', {
          succeeded: 1,
          skipped: 0,
          failed: 0,
          pending: 0
        }),
        createScanStageResult('subtitle', {
          succeeded: 1,
          skipped: 0,
          failed: 0,
          pending: 0
        }),
        createScanStageResult('cover', {
          succeeded: 1,
          skipped: 0,
          failed: 0,
          pending: 0
        })
      ]
    : kind === 'tags'
      ? [
          createScanStageResult('tags', {
            succeeded: 1,
            skipped: 0,
            failed: 0,
            pending: 0
          }),
          createScanStageResult('tagTranslations', {
            succeeded: 1,
            skipped: 0,
            failed: 0,
            pending: 0
          })
        ]
      : [createScanStageResult(kind, {
        succeeded: 1,
        skipped: 0,
        failed: 0,
        pending: 0
      })];
  return createScanTaskSummary(stages);
};

const createHarness = () => {
  const calls = [];
  const errors = [];
  const harness = {
    calls,
    errors,
    exitCode: null
  };

  harness.runner = createScanWorkerRunner({
    database: {
      knex: {
        destroy: async () => calls.push('destroy')
      }
    },
    loadSettings: async () => calls.push('load-settings'),
    assertWorker: () => calls.push('assert-worker'),
    finish: summary => calls.push(['finish', summary]),
    main: message => calls.push(['main', message]),
    close: async () => calls.push('close'),
    exit: code => {
      harness.exitCode = code;
    },
    output: {
      error: (...args) => errors.push(args)
    }
  });

  return harness;
};

describe('scan operation runner', function () {
  it('loads settings, runs the operation, closes the database and exits', async function () {
    const harness = createHarness();

    const summary = createSummary('scan');
    const code = await harness.runner(
      'scan',
      async () => {
        harness.calls.push('operation');
        return summary;
      }
    );

    expect(code).to.equal(0);
    expect(harness.calls).to.deep.equal([
      'assert-worker',
      'load-settings',
      'operation',
      ['finish', summary],
      'close',
      'destroy'
    ]);
  });

  it('reports operation errors, closes the database and exits with one', async function () {
    const harness = createHarness();
    const expectedError = new Error('扫描失败');

    const code = await harness.runner('scan', async () => {
      throw expectedError;
    });

    expect(code).to.equal(1);
    expect(harness.errors).to.deep.equal([
      ['[本地扫描] 执行异常:', expectedError]
    ]);
    expect(harness.calls).to.deep.equal([
      'assert-worker',
      'load-settings',
      ['main', '执行结果'],
      ['main', '本地扫描失败: 扫描失败'],
      'close',
      'destroy'
    ]);
  });

  it('does not touch the database when worker validation fails', async function () {
    const harness = createHarness();
    harness.runner = createScanWorkerRunner({
      database: {
        knex: {
          destroy: async () => {
            throw new Error('不应关闭数据库');
          }
        }
      },
      loadSettings: async () => harness.calls.push('load-settings'),
      assertWorker: () => {
        throw new Error('worker 只能由扫描子系统启动');
      },
      finish: () => {},
      main: () => {},
      close: async () => {},
      exit: code => {
        harness.exitCode = code;
      },
      output: {
        error: error => harness.errors.push(error)
      }
    });

    const code = await harness.runner('scan', async () => {
      harness.calls.push('operation');
    });

    expect(code).to.equal(1);
    expect(harness.calls).to.deep.equal([]);
    expect(harness.exitCode).to.equal(1);
  });

  it('rejects a summary that does not match the scan kind', async function () {
    const harness = createHarness();
    const code = await harness.runner(
      'tags',
      async () => createSummary('scan')
    );

    expect(code).to.equal(1);
    expect(harness.errors[0][1]).to.be.instanceOf(TypeError);
    expect(harness.calls).to.deep.equal([
      'assert-worker',
      'load-settings',
      ['main', '执行结果'],
      ['main', '标签同步失败: tags 扫描必须返回 2 个阶段结果.'],
      'close',
      'destroy'
    ]);
  });
});
