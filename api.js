const routes = require('./routes')
const expressJwtModule = require('express-jwt');

const { config } = require('./config');
const { issuer, audience } = require('./auth/utils')
const db = require('./database/db');

const expressJwt = expressJwtModule.expressjwt || expressJwtModule;

const getToken = (req) => {
  const authorization = req.headers.authorization;
  if (authorization && authorization.startsWith('Bearer ')) {
    return authorization.slice('Bearer '.length);
  }
  return req.query.token || null;
}

// 登录和查询当前用户共用路径，只有 POST 免认证。
const isPublicRequest = (req) => {
  const path = req.originalUrl.split('?')[0];
  if (path === '/api/health') return true;
  return path === '/api/auth/me' && req.method === 'POST';
};

// JWT 有效期内账号可能被禁用、删除或调整权限，每次请求都以数据库为准。
const verifyUserState = async (req, res, next) => {
  const name = req.user && req.user.name;
  if (!name) {
    return res.status(401).send({ error: '登录凭证缺少用户信息，请重新登录' });
  }

  try {
    const user = await db.getUserState(name);
    if (!user) {
      return res.status(401).send({ error: '该账号已被删除，请重新登录.' });
    }
    if (user.disabled === 1) {
      return res.status(401).send({ error: '该账号已被禁用，请重新登录.' });
    }

    req.user = Object.assign({}, req.user, { name: user.name, group: user.group });
    return next();
  } catch (err) {
    return next(err);
  }
};


module.exports = (app) => {
  if (config.auth) {
    const jwtMiddleware = expressJwt({ secret: config.jwtsecret, audience: audience, issuer: issuer, getToken, algorithms: ['HS256'], requestProperty: 'user' });
    app.use('/api', (req, res, next) => {
      if (isPublicRequest(req)) return next();
      return jwtMiddleware(req, res, (err) => {
        if (err) return next(err);
        return verifyUserState(req, res, next);
      });
    });
  }

  app.use('/api', routes);
};
