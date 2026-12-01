const { config } = require('../../config');
const db = require('../../database/db');
const { assertScanSubsystemProcess } = require('../scanWorkerGuard');
const { createParallelLimiter } = require('./concurrency');
const { prepareCoverEnvironment } = require('./coverOperation');
const { singleProc } = require('./librarySingleProc');
const {
  WORK_OPERATION_PLANS,
  createScanStageResult,
  createScanTaskSummary
} = require('./contracts');
const {
  collectAllFolders,
  handleDeduplication
} = require('./libraryDiscovery');
const {
  remapMovedWorks,
  runCleanupStep
} = require('./libraryReconciliation');
const reporter = require('./reporter');

const hasWork = async (workId) => {
  const work = await db.knex('t_work')
    .select('id')
    .where('id', '=', workId)
    .first();
  return Boolean(work);
};

// 本地扫描按作品计数；跳过不算失败，任意步骤失败则该作品只记一次失败。
const getLocalScanWorkResult = outcomes => {
  const results = Object.values(outcomes);
  if (results.includes('failed')) return 'failed';
  if (results.includes('blocked')) return 'pending';
  return outcomes.metadata === 'added' ? 'succeeded' : 'failed';
};

const processSingleFolder = async (folder, counts, limiter) => {
  try {
    if (await hasWork(folder.id)) return;

    const result = await limiter.call(
      singleProc,
      folder,
      WORK_OPERATION_PLANS.libraryNew
    );
    counts[getLocalScanWorkResult(result.outcomes)] += 1;
  } catch (err) {
    reporter.forWork(folder.id).error(`处理出错: ${err.message}`);
    counts.failed += 1;
  }
};

const performScan = async () => {
  assertScanSubsystemProcess();

  try {
    const limiter = createParallelLimiter();
    await prepareCoverEnvironment();

    const counts = {
      succeeded: 0,
      skipped: 0,
      failed: 0,
      pending: 0
    };

    const folderList = await collectAllFolders();
    const { uniqueFolderList } = handleDeduplication(folderList);

    reporter.main('同步路径与本地数据', { type: 'section' });
    if (config.skipCleanup) {
      reporter.main('根据设置跳过路径重映射与清理.', {
        type: 'entry'
      });
    } else {
      const remapResult = await remapMovedWorks(folderList);
      await runCleanupStep(
        folderList.length,
        remapResult.protectedWorkIds
      );
    }

    reporter.main('处理音声作品', { type: 'section' });
    await Promise.all(
      uniqueFolderList.map(folder => (
        processSingleFolder(folder, counts, limiter)
      ))
    );

    return createScanTaskSummary([
      createScanStageResult('scan', counts)
    ]);
  } catch (err) {
    reporter.main(`扫描过程中出错: ${err.message}`, {
      level: 'error',
      type: 'summary'
    });
    throw err;
  }
};

module.exports = {
  getLocalScanWorkResult,
  performScan
};
