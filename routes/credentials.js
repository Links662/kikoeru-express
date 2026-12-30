const express = require('express');
const router = express.Router();
const { check, body, validationResult } = require('express-validator');
const { hashPassword, verifyPassword, generateRandomPassword } = require('../auth/password');
const { config } = require('../config');
const db = require('../database/db');
const { closeUserSockets } = require('../state/userSockets');
const {
  USER_SETTING_KEYS,
  USER_SETTING_RANGES,
  getCurrentUsername,
  getUserSettings,
  saveUserSettings
} = require('../userSettings');

const USER_GROUPS = ['user', 'administrator'];

// 关闭用户验证时（config.auth === false）等于所有人都是管理员，这是原有的本地开发行为
const isAdministrator = req => !config.auth || (req.user !== undefined && req.user.group === 'administrator');

// db.js 里带 status 的错误（权限 / 不存在等）按原样返回，其余交给全局错误处理
const sendDbError = (res, next, err) => {
  if (err.status) return res.status(err.status).send({ error: err.message });
  return next(err);
};

const toBoolean = value => value === true || value === 'true' || value === 1 || value === '1';

// 个人设置请求体的校验：settings 必须是只包含已知键的非空对象，
// 每个已知键再单独校验整数范围并用 toInt 归一化。
const settingsValidators = [
  body('settings')
    .custom(value => {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('settings 必须为对象.');
      }
      const keys = Object.keys(value);
      if (keys.length === 0) {
        throw new Error('settings 至少需要包含一个设置项.');
      }
      const unknownKeys = keys.filter(key => !USER_SETTING_KEYS.includes(key));
      if (unknownKeys.length > 0) {
        throw new Error(`未知的设置项: ${unknownKeys.join(', ')}.`);
      }
      return true;
    }),
  ...USER_SETTING_KEYS.map(key => body(`settings.${key}`)
    .optional()
    .isInt({ min: USER_SETTING_RANGES[key].min, max: USER_SETTING_RANGES[key].max })
    .withMessage(`${key} 必须为 ${USER_SETTING_RANGES[key].min} 到 ${USER_SETTING_RANGES[key].max} 之间的整数.`)
    .toInt())
];

// 读取当前登录用户自己的设置；管理员和普通用户都可以使用。
router.get('/settings', async (req, res, next) => {
  try {
    const settings = await getUserSettings(getCurrentUsername(req));
    res.send({ settings });
  } catch (err) {
    next(err);
  }
});

// 只保存当前登录用户自己的设置；请求体里即使带了用户名也不会被采用。
router.put('/settings', settingsValidators, async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).send({ errors: errors.array() });
  }

  try {
    const settings = await saveUserSettings(getCurrentUsername(req), req.body.settings);
    res.send({ message: '设置已保存.', settings });
  } catch (err) {
    sendDbError(res, next, err);
  }
});

// 修改自己的密码：先校验当前密码，再写入新密码的哈希；不需要管理员权限。
router.put('/password', [
  body('currentPassword')
    .isString()
    .withMessage('当前密码必须为字符串.')
    .notEmpty()
    .withMessage('当前密码不能为空.'),
  body('newPassword')
    .isString()
    .withMessage('新密码必须为字符串.')
    .isLength({ min: 5 })
    .withMessage('密码长度至少为 5')
], async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).send({ errors: errors.array() });
  }

  const username = getCurrentUsername(req);

  try {
    const user = await db.getUserWithPassword(username);
    if (!user) {
      return res.status(404).send({ error: '用户不存在.' });
    }
    if (!(await verifyPassword(req.body.currentPassword, user.password))) {
      return res.status(422).send({ error: '当前密码不正确.' });
    }

    await db.updateUser({
      name: username,
      password: await hashPassword(req.body.newPassword)
    });
    res.set('Cache-Control', 'no-store');
    res.send({ message: '密码修改成功，请重新登录.' });
  } catch (err) {
    sendDbError(res, next, err);
  }
});

router.post('/user', [
  check('name')
    .isLength({ min: 5 })
    .withMessage('用户名长度至少为 5'),
  check('password')
    .isLength({ min: 5 })
    .withMessage('密码长度至少为 5'),
  check('group')
    .custom(value => {
      if (!USER_GROUPS.includes(value)) {
        throw new Error(`用户组名称必须为 ['user', 'administrator'] 的一个.`)
      }
      return true
    })
], async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).send({ errors: errors.array() });
  }

  const user = {
    name: req.body.name,
    password: req.body.password,
    group: req.body.group
  };

  if (!isAdministrator(req)) {
    return res.status(403).send({ error: '只有 administrator 账号能创建新用户.' });
  }

  try {
    await db.createUser({
      name: user.name,
      password: await hashPassword(user.password),
      group: user.group
    });
    res.send({ message: `用户 ${user.name} 创建成功.` });
  } catch (err) {
    sendDbError(res, next, err);
  }
});

// 修改用户信息：只允许管理员修改用户组，不再允许通过这里修改任意用户的密码。
// 用户修改自己的密码请走 PUT /api/credentials/password；
// 管理员重置他人密码请走 POST /api/credentials/user/reset-password。
router.put('/user', [
  check('name')
    .isLength({ min: 5 })
    .withMessage('用户名长度至少为 5'),
  body('group')
    .optional()
    .isIn(USER_GROUPS)
    .withMessage(`用户组名称必须为 ['user', 'administrator'] 的一个.`)
], async (req, res, next) => {
  if (!isAdministrator(req)) {
    return res.status(403).send({ error: '只有 administrator 账号能修改用户信息.' });
  }

  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ errors: errors.array() });
  }

  const name = req.body.name;
  const wantsGroupChange = Object.prototype.hasOwnProperty.call(req.body, 'group');
  const isSelf = req.user !== undefined && req.user.name === name;

  if (!wantsGroupChange) {
    return res.status(422).send({ error: '没有需要修改的用户信息.' });
  }

  try {
    const result = await db.updateUser({
      name,
      group: req.body.group
    });

    // 用户组变化后关闭现有 Socket，避免旧连接继续使用修改前的权限。
    if (result.groupChanged) {
      closeUserSockets(name);
    }

    // self 告诉前端修改的是调用者自己的账号；涉及权限变化时需要重新登录。
    res.send({
      message: '用户信息修改成功.',
      self: isSelf,
      group: result.group,
      groupChanged: result.groupChanged
    });
  } catch (err) {
    sendDbError(res, next, err);
  }
});

// 管理员重置任意用户的密码：服务端生成随机密码，只在本次响应中返回一次。
// 不写日志，也不主动断开 Socket——密码变更不等于账号被禁用或删除。
router.post('/user/reset-password', [
  check('name')
    .isLength({ min: 5 })
    .withMessage('用户名长度至少为 5')
], async (req, res, next) => {
  if (!isAdministrator(req)) {
    return res.status(403).send({ error: '只有 administrator 账号能重置用户密码.' });
  }

  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).send({ errors: errors.array() });
  }

  const name = req.body.name;
  const isSelf = req.user !== undefined && req.user.name === name;

  try {
    const password = generateRandomPassword();
    await db.updateUser({
      name,
      password: await hashPassword(password)
    });
    res.set('Cache-Control', 'no-store');
    res.send({
      message: `用户 ${name} 的密码已重置.`,
      password,
      self: isSelf
    });
  } catch (err) {
    sendDbError(res, next, err);
  }
});

/**
 * 启用 / 禁用账号。
 *
 * 禁用是删除之外的第二条路：内置的 admin 不允许删除，但允许禁用（这也是它唯一的
 * 下线方式）。禁用后该账号不能登录，已经签发的 token 也立刻失效，而它的评语、
 * 收藏、历史记录都保留。
 *
 * 唯一硬性限制：不能把最后一个已启用的管理员禁掉，否则管理后台就没人能进了。
 */
router.put('/user/status', [
  check('name')
    .isLength({ min: 5 })
    .withMessage('用户名长度至少为 5'),
  body('disabled')
    .isBoolean()
    .withMessage('disabled 必须为布尔值')
], (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).send({ errors: errors.array() });
  }

  if (!isAdministrator(req)) {
    return res.status(403).send({ error: '只有 administrator 账号能启用或禁用用户.' });
  }

  const name = req.body.name;
  const disabled = toBoolean(req.body.disabled);
  // 禁用的就是调用者自己的账号：前端要当场退登（这个会话在服务端已经不再可用）
  const isSelf = req.user !== undefined && req.user.name === name;

  db.setUserDisabled(name, disabled)
    .then((result) => {
      if (disabled && result.changed) {
        // 管理后台的 socket 也带着 token，禁用后要主动断开，前端才会回到登录页
        closeUserSockets(name);
      }

      res.send({
        message: disabled ? `用户 ${name} 已禁用.` : `用户 ${name} 已启用.`,
        user: { name: result.name, disabled: result.disabled },
        self: isSelf,
      });
    })
    .catch((err) => sendDbError(res, next, err));
});

router.delete('/user', [
  body('users')
    .isArray({ min: 1 })
    .withMessage('users 必须是非空数组'),
  body('users.*.name')
    .isString()
    .withMessage('users 中的每一项都必须包含用户名字符串')
], (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).send({ errors: errors.array() });
  }

  if (!isAdministrator(req)) {
    return res.status(403).send({ error: '只有 administrator 账号能删除用户.' });
  }

  const names = req.body.users.map(user => user.name);

  db.deleteUser(names)
    .then((result) => {
      closeUserSockets(result.deleted);
      res.send({ message: '删除成功.', deleted: result.deleted });
    })
    .catch((err) => sendDbError(res, next, err));
});

router.get('/users', (req, res, next) => {
  if (!isAdministrator(req)) {
    return res.status(403).send({ error: '只有 administrator 账号能浏览用户.' });
  }

  db.knex('t_user')
    .select('name', 'group', 'disabled')
    .orderBy('name', 'asc')
    .then((users) => {
      res.send({ users });
    })
    .catch((err) => {
      next(err);
    });
});

module.exports = router;
