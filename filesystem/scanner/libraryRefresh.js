const { config } = require('../../config');
const { assertScanSubsystemProcess } = require('../scanWorkerGuard');
const { createParallelLimiter } = require('./concurrency');
const { prepareCoverEnvironment } = require('./coverOperation');
const { singleProc } = require('./librarySingleProc');
const {
  WORK_OPERATION_PLANS,
  classifyOperationOutcome,
  createScanStageResult,
  createScanTaskSummary
} = require('./contracts');
const reporter = require('./reporter');

const STAGE_LABELS = Object.freeze({
  metadata: '元数据',
  subtitle: '字幕',
  cover: '封面'
});

const STATUS_LABELS = Object.freeze({
  added: '添加成功',
  updated: '更新成功',
  repaired: '修复成功',
  upgraded: '升级成功',
  delisted: '作品已下架，后续刷新已暂停',
  blocked: 'DLsite 请求受限，已暂停',
  failed: '处理失败'
});

const createStageCounts = () => ({
  succeeded: 0,
  skipped: 0,
  failed: 0,
  pending: 0
});

const createLibraryRefresh = ({
  processWork = singleProc,
  getDueWorks = null,
  createLimiter = createParallelLimiter,
  prepareCovers = prepareCoverEnvironment,
  output = reporter,
  assertWorker = assertScanSubsystemProcess
} = {}) => async () => {
  assertWorker();
  output.main('刷新作品信息', { type: 'section' });

  const selectDueWorks = getDueWorks || require('../../database/db')
    .getWorksDueForMetadataScan;
  const works = await selectDueWorks({
    batchSize: config.metadataScanBatchSize,
    staleDays: config.metadataScanStaleDays
  });
  output.main(
    works.length > 0
      ? `本次选择 ${works.length} 个作品进行刷新`
      : '没有需要刷新的作品',
    { type: 'entry' }
  );
  const counts = {
    metadata: createStageCounts(),
    subtitle: createStageCounts(),
    cover: createStageCounts()
  };
  const limiter = createLimiter();
  const context = {
    metadataState: { blocked: false }
  };

  await prepareCovers();
  if (works.length > 0) {
    output.main('刷新作品', { type: 'section' });
  }

  const recordOutcome = (workId, stage, status) => {
    const category = classifyOperationOutcome(status);
    counts[stage][category] += 1;
    if (category !== 'skipped') {
      output.recordResult(
        workId,
        status,
        counts[stage][category],
        `${STAGE_LABELS[stage] || stage}：${STATUS_LABELS[status] || status}`
      );
    }
  };

  const recordWorkOutcomes = (workId, outcomes) => {
    for (const [operation, status] of Object.entries(outcomes)) {
      recordOutcome(workId, operation, status);
    }
  };

  await Promise.all(works.map(work => limiter.call(async () => {
    try {
      const result = await processWork(
        work,
        WORK_OPERATION_PLANS.libraryRefresh,
        context
      );
      recordWorkOutcomes(work.id, result.outcomes);
    } catch (err) {
      output.forWork(work.id).error(`单作品刷新失败: ${err.message}`);
      counts.metadata.failed += 1;
      counts.subtitle.failed += 1;
      counts.cover.failed += 1;
    }
  })));

  return createScanTaskSummary([
    createScanStageResult('metadata', counts.metadata),
    createScanStageResult('subtitle', counts.subtitle),
    createScanStageResult('cover', counts.cover)
  ]);
};

const libraryRefresh = createLibraryRefresh();

module.exports = {
  createLibraryRefresh,
  libraryRefresh
};
