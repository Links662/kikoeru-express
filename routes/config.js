const express = require('express');
const { body, validationResult } = require('express-validator');
const router = express.Router();
const {
  config,
  bootstrapKeys,
  runtimeKeys,
  setBootstrapConfig,
  sharedConfigHandle
} = require('../config');
const { saveRuntimeSettings } = require('../settings');

// HTTP names are independent of config.json and SQLite setting keys. Secrets are never mapped.
const CONFIG_FIELDS = {
  version: 'version',
  production: 'production',
  dbBusyTimeout: 'db_busy_timeout',
  coverFolderDir: 'cover_folder_dir',
  databaseFolderDir: 'database_folder_dir',
  logFolderDir: 'log_folder_dir',
  coverUseDefaultPath: 'cover_use_default_path',
  dbUseDefaultPath: 'db_use_default_path',
  logUseDefaultPath: 'log_use_default_path',
  voiceWorkDefaultPath: 'voice_work_default_path',
  auth: 'auth',
  listenPort: 'listen_port',
  blockRemoteConnection: 'block_remote_connection',
  behindProxy: 'behind_proxy',
  enableGzip: 'enable_gzip',
  rootFolders: 'root_folders',
  maxParallelism: 'max_parallelism',
  expiresIn: 'expires_in',
  pageSize: 'page_size',
  listPageSize: 'list_page_size',
  recentCount: 'recent_count',
  rewindSeekTime: 'rewind_seek_time',
  forwardSeekTime: 'forward_seek_time',
  tagLanguage: 'tag_language',
  retry: 'retry',
  dlsiteTimeout: 'dlsite_timeout',
  metadataScanBatchSize: 'metadata_scan_batch_size',
  metadataScanStaleDays: 'metadata_scan_stale_days',
  hvdbTimeout: 'hvdb_timeout',
  retryDelay: 'retry_delay',
  httpProxyHost: 'http_proxy_host',
  httpProxyPort: 'http_proxy_port',
  skipCleanup: 'skip_cleanup',
  coverUpgradeIntervalDays: 'cover_upgrade_interval_days',
  coverUpgradeTypes: 'cover_upgrade_types'
};

const ROOT_FOLDER_FIELDS = { id: 'id', name: 'name', path: 'path', maxRecursionDepth: 'max_recursion_depth' };
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const mapFields = (source, fields, fromApi = false) => Object.fromEntries(
  Object.entries(fields).flatMap(([internal, wire]) => {
    const sourceKey = fromApi ? wire : internal;
    return hasOwn(source, sourceKey) ? [[fromApi ? internal : wire, source[sourceKey]]] : [];
  })
);
const pick = (source, keys) => Object.fromEntries(keys.filter(key => hasOwn(source, key)).map(key => [key, source[key]]));
const apiConfigKeys = new Set(Object.values(CONFIG_FIELDS));
const apiRootKeys = new Set(Object.values(ROOT_FOLDER_FIELDS));
const hasOnlyFields = (value, allowed) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => allowed.has(key));

const toApiConfig = source => {
  const result = mapFields(source, CONFIG_FIELDS);
  if (hasOwn(result, 'root_folders')) {
    result.root_folders = source.rootFolders.map(folder => mapFields(folder, ROOT_FOLDER_FIELDS));
  }
  return result;
};

const fromApiConfig = source => {
  const result = mapFields(source, CONFIG_FIELDS, true);
  if (hasOwn(result, 'rootFolders')) {
    result.rootFolders = source.root_folders.map(folder => mapFields(folder, ROOT_FOLDER_FIELDS, true));
  }
  delete result.production;
  if (process.env.NODE_ENV === 'production' || config.production) delete result.auth;
  return result;
};

// 五个全局参数沿用保存时的整数范围，校验 HTTP 字段后再映射回内部名称。
const runtimeSettingRanges = {
  page_size: { min: 1, max: 100 },
  list_page_size: { min: 1, max: 200 },
  recent_count: { min: 1, max: 100 },
  rewind_seek_time: { min: 1, max: 60 },
  forward_seek_time: { min: 1, max: 300 }
};

const runtimeSettingValidators = Object.entries(runtimeSettingRanges).map(([key, { min, max }]) => (
  body(`config.${key}`)
    .optional()
    .isInt({ min, max })
    .withMessage(`${key} 必须为 ${min} 到 ${max} 之间的整数.`)
    .toInt()
));

router.put('/admin', [
  body('config').isObject().withMessage('config 必须为对象.').bail()
    .custom(value => hasOnlyFields(value, apiConfigKeys)).withMessage('存在不支持的配置字段.'),
  body('config.root_folders').optional().isArray().withMessage('root_folders 必须为数组.'),
  body('config.root_folders.*').custom(value => hasOnlyFields(value, apiRootKeys))
    .withMessage('存储目录配置字段无效.'),
  ...runtimeSettingValidators
], async (req, res) => {
  if (config.auth && (!req.user || req.user.group !== 'administrator')) {
    return res.status(403).send({ error: '只有 administrator 账号能修改配置文件.' });
  }

  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ errors: errors.array() });
  }

  const incomingConfig = fromApiConfig(req.body.config);
  await saveRuntimeSettings(pick(incomingConfig, runtimeKeys));
  setBootstrapConfig(pick(incomingConfig, bootstrapKeys));
  res.send({ message: '保存成功.', config: toApiConfig(config) });
});

router.get('/admin', (req, res) => {
  if (config.auth && (!req.user || req.user.group !== 'administrator')) {
    return res.status(403).send({ error: '只有 administrator 账号能读取管理配置文件.' });
  }

  res.send({ config: toApiConfig(config) });
});

// 播放器快进/快退秒数属于全局配置，所有账号读取同一组值。
router.get('/shared', (req, res) => {
  res.send({ shared_config: toApiConfig(sharedConfigHandle.export()) });
});

module.exports = router;
