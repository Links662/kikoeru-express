const express = require('express');
const router = express.Router();
const { config } = require('../config');
const db = require('../database/db');
const { query, body } = require('express-validator');
const { isValidRequest } = require('./utils/validate');
const { emitToUser } = require('../state/userSockets');
const { getCurrentUsername } = require('../auth/utils');

const normalizeHistoryRecord = (history) => {
  if (!history) return history;

  return {
    ...history,
    work_id: Number(history.work_id),
    file_index: Number(history.file_index),
    nsfw: Boolean(history.nsfw)
  };
};

const parseTime = value => {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string' || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return NaN;
  return Number(value);
};

router.put('/',
  body('work_id').isInt(),
  body('file_index').isInt(),
  body('file_name').isString(),
  body('total_time').customSanitizer(parseTime).custom(value => Number.isFinite(value) && value > 0),
  body('play_time').customSanitizer(parseTime).custom((value, { req }) => (
    Number.isFinite(value) && value >= 0 && value <= req.body.total_time
  )),
  async (req, res) => {
    if (!isValidRequest(req, res)) return;

    const username = getCurrentUsername(req);
    const workId = parseInt(req.body.work_id);
    const fileIndex = parseInt(req.body.file_index);

    await db.insertHistory(
      username,
      workId,
      fileIndex,
      req.body.file_name,
      // 历史表按整秒存储，不足一秒的有效音频也需保留正时长。
      Math.trunc(req.body.play_time),
      Math.max(1, Math.trunc(req.body.total_time))
    );

    // 写入成功后只通知该账号，主界面的历史列表可以立即做增量更新。
    const history = normalizeHistoryRecord(
      await db.getHistoryByWorkId(username, workId, fileIndex)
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
  query('work_id'),
  query('file_index'),
  async (req, res) => {
    if (!isValidRequest(req, res)) return;

    const username = getCurrentUsername(req);

    const history = normalizeHistoryRecord(
      await db.getHistoryByWorkId(
        username,
        req.query.work_id,
        req.query.file_index
      )
    );

    res.send(history);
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
