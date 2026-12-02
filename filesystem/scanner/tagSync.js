const {
  scrapeTagCatalogFromDLsite,
  scrapeTagTranslationsFromWorkFromDLsite,
  isDlsiteBlockedError
} = require('../../scraper/dlsite');
const db = require('../../database/db');
const { formatRJLabel } = require('../../utils/workId');
const { assertScanSubsystemProcess } = require('../scanWorkerGuard');
const {
  createScanStageResult,
  createScanTaskSummary
} = require('./contracts');
const reporter = require('./reporter');

const createTagScan = ({
  scrapeCatalog = scrapeTagCatalogFromDLsite,
  scrapeWorkTranslations = scrapeTagTranslationsFromWorkFromDLsite,
  upsertCatalog = db.upsertTagCatalog,
  getMissingTargets = db.getMissingTagTranslationTargets,
  saveMissingTranslations = db.saveMissingTagTranslations,
  output = reporter,
  assertWorker = assertScanSubsystemProcess
} = {}) => async () => {
  assertWorker();

  output.main('扫描 DLsite 标签列表', { type: 'section' });
  output.main('正在抓取日文、简体中文和繁体中文标签...', {
    type: 'entry'
  });

  const tags = await scrapeCatalog();
  const counts = await upsertCatalog(tags);
  const targets = await getMissingTargets();
  const targetsByWork = new Map();
  const skippedTagIds = [];
  let skipped = 0;

  for (const target of targets) {
    if (!Number.isInteger(target.workId) || target.workId <= 0) {
      skipped += 1;
      skippedTagIds.push(target.tagId);
      continue;
    }
    if (!targetsByWork.has(target.workId)) {
      targetsByWork.set(target.workId, []);
    }
    targetsByWork.get(target.workId).push(target.tagId);
  }

  const activeTargetCount = targets.length - skipped;
  let succeeded = 0;
  let failed = 0;
  let blocked = false;

  if (activeTargetCount > 0) {
    output.main(`发现 ${activeTargetCount} 个标签缺少多语言翻译，开始按作品补齐...`, {
      type: 'section'
    });
  } else if (targets.length === 0) {
    output.main('所有标签均已有翻译，无需补齐', {
      type: 'entry',
      level: 'success'
    });
  }
  if (skippedTagIds.length > 0) {
    output.main(
      `${skippedTagIds.length} 个标签没有关联作品，跳过补齐: ${skippedTagIds.join(', ')}`,
      {
        type: 'entry',
        level: 'warn'
      }
    );
  }

  for (const [workId, tagIds] of targetsByWork) {
    if (blocked) break;
    const workLabel = formatRJLabel(workId);

    output.main(`[${workLabel}] 正在补齐 ${tagIds.length} 个标签...`, {
      type: 'entry'
    });

    try {
      const translations = await scrapeWorkTranslations(workId, tagIds);
      await saveMissingTranslations(translations);
      const foundIds = new Set(translations.map(tag => Number(tag.id)));
      const resolvedIds = tagIds.filter(id => foundIds.has(Number(id)));
      const unresolvedIds = tagIds.filter(id => !foundIds.has(Number(id)));
      const resolved = resolvedIds.length;

      succeeded += resolved;
      failed += tagIds.length - resolved;
      output.main(
        `[${workLabel}] 补齐 ${resolved} 个标签: ${resolvedIds.join(', ') || '无'}`,
        {
        type: 'entry',
        level: resolved === tagIds.length ? 'success' : 'warn'
        }
      );
      if (unresolvedIds.length > 0) {
        output.main(
          `[${workLabel}] 未能从 API 响应中取得标签: ${unresolvedIds.join(', ')}`,
          {
            type: 'entry',
            level: 'warn'
          }
        );
      }
    } catch (error) {
      if (isDlsiteBlockedError(error)) {
        blocked = true;
        const remaining = activeTargetCount - succeeded - failed;
        output.main(
          `DLsite 请求受限，暂停剩余 ${remaining} 个标签的翻译补齐: ${error.message}`,
          {
          type: 'entry',
          level: 'warn'
          }
        );
        continue;
      }

      failed += tagIds.length;
      output.main(
        `[${workLabel}] 标签翻译补齐失败（${tagIds.join(', ')}）: ${error.message}`,
        {
          type: 'entry',
          level: 'error'
        }
      );
    }
  }

  const pending = blocked ? activeTargetCount - succeeded - failed : 0;
  return createScanTaskSummary([
    createScanStageResult('tags', {
      succeeded: counts.inserted + counts.updated,
      skipped: 0,
      failed: 0,
      pending: 0
    }),
    createScanStageResult('tagTranslations', {
      succeeded,
      skipped,
      failed,
      pending
    })
  ]);
};

const performTagScan = createTagScan();

module.exports = {
  createTagScan,
  performTagScan
};
