const { config } = require('./config');
const { httpError } = require('./database/db');

const SETTING_TABLE = 't_user_setting';

// 个人设置默认值。所有值都是整数，单位与旧的全站配置保持一致：
// pageSize / listPageSize / recentCount 为条数，rewindSeekTime / forwardSeekTime 为秒。
const DEFAULT_USER_SETTINGS = Object.freeze({
  pageSize: 12,
  listPageSize: 50,
  recentCount: 20,
  rewindSeekTime: 5,
  forwardSeekTime: 30
});

const USER_SETTING_RANGES = Object.freeze({
  pageSize: Object.freeze({ min: 1, max: 100 }),
  listPageSize: Object.freeze({ min: 1, max: 200 }),
  recentCount: Object.freeze({ min: 1, max: 100 }),
  rewindSeekTime: Object.freeze({ min: 1, max: 60 }),
  forwardSeekTime: Object.freeze({ min: 1, max: 300 })
});

const USER_SETTING_KEYS = Object.freeze(Object.keys(DEFAULT_USER_SETTINGS));

const getDatabaseKnex = () => require('./database/db').knex;

const isKnownSettingKey = key => USER_SETTING_KEYS.includes(key);

const validateSettingValue = (key, value) => {
  const { min, max } = USER_SETTING_RANGES[key];
  if (!Number.isInteger(value) || value < min || value > max) {
    throw httpError(422, `${key} 必须为 ${min} 到 ${max} 之间的整数.`);
  }
  return value;
};

/**
 * 校验并归一化一次部分更新。
 * 未知键直接拒绝；没有可更新的已知键时按空更新处理（422）。
 * @param {Object} partial 只包含需要修改的设置项
 * @returns {Object} 可写入数据库的键值
 */
const normalizePartialSettings = (partial) => {
  if (partial === null || typeof partial !== 'object' || Array.isArray(partial)) {
    throw httpError(422, 'settings 必须为对象.');
  }

  const unknownKeys = Object.keys(partial).filter(key => !isKnownSettingKey(key));
  if (unknownKeys.length > 0) {
    throw httpError(422, `未知的设置项: ${unknownKeys.join(', ')}.`);
  }

  const update = {};
  for (const key of USER_SETTING_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(partial, key)) continue;
    update[key] = validateSettingValue(key, partial[key]);
  }

  if (Object.keys(update).length === 0) {
    throw httpError(422, '没有需要保存的设置项.');
  }
  return update;
};

/**
 * 把数据库里的 JSON 文本转回整数；损坏或越界的值按缺失处理，回退默认值。
 */
const decodeStoredValue = (key, raw) => {
  let value;
  try {
    value = JSON.parse(raw);
  } catch (err) {
    return undefined;
  }

  const { min, max } = USER_SETTING_RANGES[key];
  if (!Number.isInteger(value) || value < min || value > max) return undefined;
  return value;
};

/**
 * 读取指定用户的完整设置，缺行或缺少某个键时回退默认值。
 * @param {String} username 用户名
 * @param {Object} [database] 可选的 knex 实例（测试注入用）
 * @returns {Promise<Object>} 包含五个设置的完整对象
 */
const getUserSettings = async (username, database = getDatabaseKnex()) => {
  const settings = { ...DEFAULT_USER_SETTINGS };
  const rows = await database(SETTING_TABLE)
    .select('key', 'value')
    .where('user_name', '=', username);

  for (const row of rows) {
    if (!isKnownSettingKey(row.key)) continue;
    const value = decodeStoredValue(row.key, row.value);
    if (value !== undefined) settings[row.key] = value;
  }

  return settings;
};

/**
 * 只更新传入的已知设置项，写入后返回合并默认值后的完整设置。
 * @param {String} username 用户名
 * @param {Object} partial 只包含需要修改的设置项
 * @param {Object} [database] 可选的 knex 实例（测试注入用）
 * @returns {Promise<Object>} 保存后的完整设置
 */
const saveUserSettings = async (username, partial, database = getDatabaseKnex()) => {
  const update = normalizePartialSettings(partial);

  await database.transaction(async trx => {
    for (const [key, value] of Object.entries(update)) {
      await trx(SETTING_TABLE)
        .insert({
          user_name: username,
          key,
          value: JSON.stringify(value),
          updated_at: trx.fn.now()
        })
        .onConflict(['user_name', 'key'])
        .merge(['value', 'updated_at']);
    }
  });

  return getUserSettings(username, database);
};

/**
 * 解析当前请求对应的用户名，规则与现有路由保持一致：
 * 启用认证时取 JWT 校验后的 req.user.name，未启用认证时视为内置 admin。
 * @param {Object} req Express 请求
 * @returns {String} 用户名
 */
const getCurrentUsername = req => (config.auth ? req.user.name : 'admin');

module.exports = {
  SETTING_TABLE,
  DEFAULT_USER_SETTINGS,
  USER_SETTING_RANGES,
  USER_SETTING_KEYS,
  normalizePartialSettings,
  getUserSettings,
  saveUserSettings,
  getCurrentUsername
};
