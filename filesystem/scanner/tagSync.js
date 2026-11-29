const {
  scrapeTagCatalogFromDLsite
} = require('../../scraper/dlsite');
const db = require('../../database/db');
const { assertScanSubsystemProcess } = require('../scanWorkerGuard');
const {
  createScanStageResult,
  createScanTaskSummary
} = require('./contracts');
const reporter = require('./reporter');

const performTagScan = async () => {
  assertScanSubsystemProcess();

  reporter.main('扫描 DLsite 标签列表', { type: 'section' });
  reporter.main('正在抓取日文、简体中文和繁体中文标签...', {
    type: 'entry'
  });

  const tags = await scrapeTagCatalogFromDLsite();
  const counts = await db.upsertTagCatalog(tags);
  return createScanTaskSummary([
    createScanStageResult('tags', {
      succeeded: counts.inserted + counts.updated,
      skipped: 0,
      failed: 0,
      pending: 0
    })
  ]);
};

module.exports = {
  performTagScan
};
