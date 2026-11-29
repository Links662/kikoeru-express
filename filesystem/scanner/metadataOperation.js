const {
  scrapeWorkMetadataFromDLsite,
  isDlsiteBlockedError
} = require('../../scraper/dlsite');
const db = require('../../database/db');
const { assertScanSubsystemProcess } = require('../scanWorkerGuard');
const reporter = require('./reporter');

const DELISTED_WORK_UPDATE_TIME = '2099-01-01 00:00:00';

const createMetadataOperation = ({
  scrapeMetadata = scrapeWorkMetadataFromDLsite,
  updateWork = db.updateWorkMetadata,
  deferRefresh = db.deferWorkRefresh,
  insertWork = db.insertWorkMetadata,
  output = reporter,
  assertWorker = assertScanSubsystemProcess
} = {}) => {
  const refresh = async (workId) => {
    const workLog = output.forWork(workId);

    try {
      const metadata = await scrapeMetadata(workId);
      metadata.id = workId;
      const updateOptions = metadata.isDelisted
        ? { updateTime: DELISTED_WORK_UPDATE_TIME }
        : {};
      await updateWork(metadata, updateOptions);
      return 'updated';
    } catch (err) {
      if (err.code === 'DLSITE_PRODUCT_UNAVAILABLE') {
        try {
          await deferRefresh(workId, DELISTED_WORK_UPDATE_TIME);
          workLog.warn('作品已下架，刷新时间已推迟至 2099 年.');
          return 'delisted';
        } catch (dbError) {
          workLog.error(`在延期下架作品时出错: ${dbError.message}`);
          return 'failed';
        }
      }

      if (isDlsiteBlockedError(err)) {
        workLog.warn(`DLsite 请求受限，暂停剩余元数据扫描: ${err.message}`);
        return 'blocked';
      }

      workLog.error(`在抓取元数据过程中出错: ${err.message}`);
      return 'failed';
    }
  };

  const importWork = async (work) => {
    const workLog = output.forWork(work.id);

    try {
      workLog.progress('从 DLsite 抓取新作品元数据...');
      const metadata = await scrapeMetadata(work.id);
      metadata.id = work.id;
      metadata.rootFolderId = work.rootFolderId;
      metadata.dir = work.relativePath;
      await insertWork(metadata);
      return 'added';
    } catch (err) {
      workLog.error(`在导入元数据过程中出错: ${err.message}`);
      return 'failed';
    }
  };

  return async (work, mode) => {
    assertWorker();
    if (mode === 'refresh') return refresh(work.id);
    if (mode === 'import') return importWork(work);
    throw new Error(`未知的元数据操作模式: ${mode}`);
  };
};

const runMetadataOperation = createMetadataOperation();

module.exports = {
  createMetadataOperation,
  runMetadataOperation
};
