const express = require('express');
const router = express.Router();
const path = require('path');
const { config, findRootFolder } = require('../config');
const { getTrackList, isTrackId, isAudioTrack } = require('../filesystem/utils');
const db = require('../database/db');
const { query, body } = require('express-validator');
const { isValidRequest } = require('./utils/validate');
const { emitToUser } = require('../state/userSockets');
const { getCurrentUsername } = require('../auth/utils');

const isLegacyIndex = value => (typeof value === 'number' || typeof value === 'string') &&
  /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value));

const hasTrackSelector = ({ track_id: trackId, file_index: fileIndex } = {}) => (
  trackId != null ? isTrackId(trackId) && fileIndex == null : isLegacyIndex(fileIndex)
);

const normalizeHistoryRecord = (history) => {
  if (!history) return history;

  const key = history.file_index;
  return {
    ...history,
    work_id: Number(history.work_id),
    track_id: isTrackId(key) ? key : null,
    file_index: isLegacyIndex(key) ? Number(key) : null,
    nsfw: Boolean(history.nsfw)
  };
};

const findHistoryForTrack = async (username, workId, trackId) => {
  const history = await db.getHistoryByWorkId(username, workId);
  if (!history) return;
  if (isTrackId(history.file_index)) {
    return history.file_index === trackId ? history : undefined;
  }
  if (!isLegacyIndex(history.file_index) || !history.file_name) return;

  const work = await db.getWorkTrackLocation(workId);
  const rootFolder = work && findRootFolder(work);
  if (!rootFolder) return;
  try {
    const tracks = await getTrackList(workId, path.join(rootFolder.path, work.dir));
    const matching = tracks.filter(track => track.title === history.file_name && isAudioTrack(track));
    // 旧索引已经不可信，只恢复文件名完全一致且无歧义的音频。
    if (matching.length === 1 && matching[0].trackId === trackId) return history;
  } catch {
    // 文件暂时不可读时不恢复旧断点，不尝试用旧序号猜测。
  }
};

const parseTime = value => {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string' || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return NaN;
  return Number(value);
};

router.put('/',
  body('work_id').isInt(),
  body().custom(hasTrackSelector),
  body('file_name').isString(),
  body('total_time').customSanitizer(parseTime).custom(value => Number.isFinite(value) && value > 0),
  body('play_time').customSanitizer(parseTime).custom((value, { req }) => (
    Number.isFinite(value) && value >= 0 && value <= req.body.total_time
  )),
  async (req, res) => {
    if (!isValidRequest(req, res)) return;

    const username = getCurrentUsername(req);
    const workId = parseInt(req.body.work_id);
    const trackKey = req.body.track_id ?? Number(req.body.file_index);

    await db.insertHistory(
      username,
      workId,
      trackKey,
      req.body.file_name,
      // 历史表按整秒存储，不足一秒的有效音频也需保留正时长。
      Math.trunc(req.body.play_time),
      Math.max(1, Math.trunc(req.body.total_time))
    );

    // 写入成功后只通知该账号，主界面的历史列表可以立即做增量更新。
    const history = normalizeHistoryRecord(
      await db.getHistoryByWorkId(username, workId, trackKey)
    );
    if (history) {
      emitToUser(username, 'HISTORY_UPDATED', {
        history,
        limit: config.recentCount
      });
    }

    res.send({ message: '历史记录添加成功' });
  }
);

router.get('/getByWorkIdIndex',
  query('work_id').isInt(),
  query().custom(hasTrackSelector),
  async (req, res) => {
    if (!isValidRequest(req, res)) return;

    const username = getCurrentUsername(req);
    const workId = Number(req.query.work_id);
    const trackId = req.query.track_id;
    const history = trackId == null
      ? await db.getHistoryByWorkId(username, workId, Number(req.query.file_index))
      : await findHistoryForTrack(username, workId, trackId);

    res.send(normalizeHistoryRecord(history));
  }
);

router.get('/recent',
  async (req, res) => {
    if (!isValidRequest(req, res)) return;
    const username = getCurrentUsername(req);

    const history = (
      await db.getHistoryGroupByWorkId(username, config.recentCount)
    ).map(normalizeHistoryRecord);

    res.send(history);
  }
);

router.delete('/recent',
  async (req, res) => {
    if (!isValidRequest(req, res)) return;
    const username = getCurrentUsername(req);

    await db.deleteHistoryByUserName(username);
    res.send({ message: '历史记录已清空' });
  }
);

module.exports = router;
