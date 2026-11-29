const _ = require('lodash'); 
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

const filterConfig = (_config, option = 'read') => {
  const currentConfig = config;
  const configClone = _.cloneDeep(_config);
  delete configClone.md5secret;
  delete configClone.jwtsecret;
  if (option === 'write') {
    delete configClone.production;
    if (process.env.NODE_ENV === 'production' || currentConfig.production) {
      delete configClone.auth;
    }
  }
  return configClone;
}

router.put('/admin', [
  body('config').isObject().withMessage('config must be an object')
], async (req, res) => {
  if (config.auth && (!req.user || req.user.group !== 'administrator')) {
    return res.status(403).send({ error: '只有 administrator 账号能修改配置文件.' });
  }

  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({ errors: errors.array() });
  }

  const incomingConfig = filterConfig(req.body.config, 'write');
  await saveRuntimeSettings(_.pick(incomingConfig, runtimeKeys));
  setBootstrapConfig(_.pick(incomingConfig, bootstrapKeys));
  res.send({
    message: '保存成功.',
    config: filterConfig(config, 'read')
  });
});

router.get('/admin', (req, res) => {
  if (config.auth && (!req.user || req.user.group !== 'administrator')) {
    return res.status(403).send({ error: '只有 administrator 账号能读取管理配置文件.' });
  }

  res.send({ config: filterConfig(config, 'read') });
});

router.get('/shared', (req, res) => {
  res.send({ sharedConfig: sharedConfigHandle.export() });
});

module.exports = router;
