const db = require('../../database/db');
const { loadRuntimeSettings } = require('../../settings');
const { assertScanSubsystemProcess } = require('../scanWorkerGuard');
const { assertScanTaskSummary } = require('./contracts');
const reporter = require('./reporter');
const { installWorkerMessageHandler } = require('./workerMessages');

installWorkerMessageHandler();

const SCAN_KIND_LABELS = Object.freeze({
  scan: '本地扫描',
  update: '作品刷新',
  tags: '标签同步'
});

const createScanWorkerRunner = ({
  database = db,
  loadSettings = loadRuntimeSettings,
  assertWorker = assertScanSubsystemProcess,
  finish = reporter.finish,
  main = reporter.main,
  close = reporter.close,
  exit = process.exit,
  output = console
} = {}) => async (kind, operation) => {
  let exitCode = 0;
  let databaseMayBeOpen = false;
  const scanLabel = SCAN_KIND_LABELS[kind] || kind;

  try {
    assertWorker();
    databaseMayBeOpen = true;
    await loadSettings();
    const summary = await operation();
    finish(assertScanTaskSummary(kind, summary));
  } catch (err) {
    output.error(`[${scanLabel}] 执行异常:`, err);
    main('执行结果', { type: 'section' });
    main(`${scanLabel}失败: ${err.message || err}`, {
      level: 'error',
      type: 'summary'
    });
    exitCode = 1;
  } finally {
    try {
      await close();
    } catch (err) {
      output.error(`[${scanLabel}] 关闭扫描日志失败:`, err);
      exitCode = 1;
    }
    if (databaseMayBeOpen) {
      try {
        await database.knex.destroy();
      } catch (err) {
        output.error(`[${scanLabel}] 关闭数据库连接失败:`, err);
        exitCode = 1;
      }
    }
  }

  exit(exitCode);
  return exitCode;
};

const runScanWorker = createScanWorkerRunner();

module.exports = {
  createScanWorkerRunner,
  runScanWorker
};
