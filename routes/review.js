const express = require('express');
const router = express.Router();
const { query, body } = require('express-validator');
const { getPageSize } = require('../config');
const db = require('../database/db');
const normalize = require('./utils/normalize');
const { isValidRequest } = require('./utils/validate');
const { getCurrentUsername } = require('../auth/utils');

router.get('/',
  query().custom(params => Object.keys(params).every(key => ['page', 'sort_by', 'sort', 'seed', 'filter', 'token'].includes(key)))
    .withMessage('无效的收听进度查询参数'),
  query('page').optional({nullable: true}).isInt(),
  query('sort_by').optional().custom(db.isReviewSortOrder).withMessage('无效的收听进度排序方式'),
  query('sort').optional({nullable: true}).isIn(['desc', 'asc']),
  query('seed').optional({nullable: true}).isInt(),
  query('filter').optional({nullable: true}).isIn(['marked', 'listening', 'listened', 'replay', 'postponed']),
  // eslint-disable-next-line no-unused-vars
  async (req, res, next) => {
    if(!isValidRequest(req, res)) return;

    const currentPage = parseInt(req.query.page) || 1;
    const sortBy = req.query.sort_by;
    const sort = req.query.sort || 'desc';
    const offset = (currentPage - 1) * getPageSize();
    const username = getCurrentUsername(req);
    const filter = req.query.filter;

    try {
      const { works, totalCount } = await db.getWorksWithReviews({ username: username, limit: getPageSize(), offset: offset, orderBy: sortBy, sortOption: sort, filter });

      normalize(works);

      res.send({
        works,
        pagination: {
          current_page: currentPage,
          page_size: getPageSize(),
          total_count: totalCount
        }
      });
    } catch(err) {
      res.status(500).send({error: '查询过程中出错'});
      console.error('查询作品进度与评分失败:', err)
    }
});

router.put('/',
  query().custom(params => Object.keys(params).every(key => ['star_only', 'progress_only', 'token'].includes(key)))
    .withMessage('无效的评价查询参数'),
  body().custom(fields => fields && Object.keys(fields).every(key => ['work_id', 'rating', 'review_text', 'progress'].includes(key)))
    .withMessage('无效的评价字段'),
  body('work_id').isInt(),
  body('rating').optional({nullable: true}).isInt(),
  body('progress').optional({nullable: true}).isIn(['marked', 'listening', 'listened', 'replay', 'postponed']),
  query('star_only').optional({nullable: true}).isIn(['true', 'false']),
  query('progress_only').optional({nullable: true}).isIn(['true', 'false']),
  async (req, res) => {
    if(!isValidRequest(req, res)) return;

    const username = getCurrentUsername(req);
    const starOnly = req.query.star_only !== 'false';
    const progressOnly = req.query.progress_only === 'true';
    const record = await db.updateUserReview(
      username,
      req.body.work_id,
      req.body.rating,
      req.body.review_text,
      req.body.progress,
      starOnly,
      progressOnly
    );
    const message = progressOnly ? '更新进度成功' : '评价成功';
    res.send({ message, record });
});

router.put('/note',
  body().custom(fields => fields && Object.keys(fields).every(key => ['work_id', 'review_text'].includes(key)))
    .withMessage('无效的短评请求字段'),
  body('work_id').isInt({ min: 1 }).withMessage('作品 ID 无效'),
  body('review_text').isString().withMessage('短评必须为文本'),
  async (req, res) => {
    if (!isValidRequest(req, res)) return;

    const username = getCurrentUsername(req);
    const record = await db.updateUserReviewNote(username, req.body.work_id, req.body.review_text);
    res.send({ message: '短评已保存', record });
});

router.delete('/',
  query('work_id').isInt(),
  async (req, res) => {
    if(!isValidRequest(req, res)) return;

    const username = getCurrentUsername(req);
    await db.deleteUserReview(username, req.query.work_id);
    res.send({message: '删除标记成功'});
});

module.exports = router;
