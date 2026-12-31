const jwt = require('jsonwebtoken');

const { config } = require('../config');

const issuer = 'http://kikoeru'
const audience = 'http://kikoeru/api'


const signPayload = (payload) => jwt.sign(payload, config.jwtsecret, {expiresIn: config.expiresIn});

/**
 * 解析当前请求对应的用户名，规则与现有路由保持一致：
 * 启用认证时取 JWT 校验后的 req.user.name，未启用认证时视为内置 admin。
 * 只用于密码、收藏、历史、评论等按用户隔离的数据；内容与播放器参数已回归全局配置。
 * @param {Object} req Express 请求
 * @returns {String} 用户名
 */
const getCurrentUsername = req => (config.auth ? req.user.name : 'admin');

const signToken = (user) => {
  // RFC 7519
  const payload = {
    iss: issuer,
    sub: user.name,
    aud: audience,
    name: user.name,
    group: user.group
  }
  return signPayload(payload)
}

module.exports = {
  signToken,
  getCurrentUsername,
  issuer,
  audience
}
