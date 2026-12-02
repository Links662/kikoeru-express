const {
  scrapeTagCatalogFromDLsite,
  scrapeTagTranslationsFromWorkFromDLsite,
  isDlsiteBlockedError
} = require('../../scraper/dlsite');
const db = require('../../database/db');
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
  let skipped = 0;

  for (const target of targets) {
    if (!Number.isInteger(target.workId) || target.workId <= 0) {
      skipped += 1;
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
  }

  for (const [workId, tagIds] of targetsByWork) {
    if (blocked) break;

    output.main(`正在从作品 ${workId} 补齐 ${tagIds.length} 个标签...`, {
      type: 'entry'
    });

    try {
      const translations = await scrapeWorkTranslations(workId, tagIds);
      await saveMissingTranslations(translations);
      const foundIds = new Set(translations.map(tag => Number(tag.id)));
      const resolved = tagIds.filter(id => foundIds.has(Number(id))).length;

      succeeded += resolved;
      failed += tagIds.length - resolved;
      output.main(`作品 ${workId} 补齐 ${resolved} 个标签.`, {
        type: 'entry',
        level: resolved === tagIds.length ? 'success' : 'warn'
      });
    } catch (error) {
      if (isDlsiteBlockedError(error)) {
        blocked = true;
        output.main(`DLsite 请求受限，暂停标签翻译补齐: ${error.message}`, {
          type: 'entry',
          level: 'warn'
        });
        continue;
      }

      failed += tagIds.length;
      output.main(`作品 ${workId} 标签翻译补齐失败: ${error.message}`, {
        type: 'entry',
        level: 'error'
      });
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
