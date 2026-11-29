const path = require('path');

const db = require('../../database/db');
const { getTrackList, hasLrc } = require('../utils');
const { findRootFolder } = require('../../config');
const { assertScanSubsystemProcess } = require('../scanWorkerGuard');
const reporter = require('./reporter');

const loadWork = async (workId) => db.knex('t_work')
  .select('id', 'root_folder_id', 'dir', 'subtitle')
  .where('id', '=', workId)
  .first();

const createSubtitleOperation = ({
  loadSubtitleWork = loadWork,
  listTracks = getTrackList,
  detectSubtitle = hasLrc,
  updateSubtitle = db.updateWorkSubtitle,
  findRoot = findRootFolder,
  output = reporter,
  assertWorker = assertScanSubsystemProcess
} = {}) => async (workReference) => {
  assertWorker();
  const workLog = output.forWork(workReference.id);

  try {
    const work = await loadSubtitleWork(workReference.id);
    if (!work) {
      workLog.error('数据库中找不到作品记录，无法扫描字幕.');
      return 'failed';
    }

    const rootFolder = findRoot(work);
    if (!rootFolder) {
      workLog.error(`找不到根目录 #${work.root_folder_id}.`);
      return 'failed';
    }

    const tracks = await listTracks(
      work.id,
      path.join(rootFolder.path, work.dir)
    );
    const subtitle = detectSubtitle(tracks);
    if (Boolean(work.subtitle) === subtitle) return 'skipped';

    await updateSubtitle(work.id, subtitle);
    workLog.console(
      `中文字幕状态已更新为: ${subtitle ? '中文字幕' : '无中文字幕'}.`,
      { level: 'success', type: 'entry' }
    );
    return 'updated';
  } catch (err) {
    workLog.error(`扫描中文字幕失败: ${err.message}`);
    return 'failed';
  }
};

const runSubtitleOperation = createSubtitleOperation();

module.exports = {
  createSubtitleOperation,
  runSubtitleOperation
};
