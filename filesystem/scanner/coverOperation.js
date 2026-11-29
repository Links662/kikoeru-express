const fs = require('fs');

const { removeTemporaryCoverFiles } = require('../utils');
const { config } = require('../../config');
const { assertScanSubsystemProcess } = require('../scanWorkerGuard');
const {
  fetchCover,
  maintainCovers
} = require('./coverMaintenance');

const prepareCoverEnvironment = async () => {
  if (!fs.existsSync(config.coverFolderDir)) {
    fs.mkdirSync(config.coverFolderDir, { recursive: true });
  }

  // 上次扫描被中断时可能留下 .part 半成品。
  await removeTemporaryCoverFiles();
};

const createCoverOperation = ({
  maintain = maintainCovers,
  fetch = fetchCover,
  assertWorker = assertScanSubsystemProcess
} = {}) => async (work, mode) => {
  assertWorker();
  if (mode === 'maintain') return maintain(work.id);
  if (mode === 'fetch') return fetch(work.id);
  throw new Error(`未知的封面操作模式: ${mode}`);
};

const runCoverOperation = createCoverOperation();

module.exports = {
  createCoverOperation,
  prepareCoverEnvironment,
  runCoverOperation
};
