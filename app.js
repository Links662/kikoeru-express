#!/usr/bin/env node

require('dotenv').config()
const path = require('path');
const express = require('express');

const compression = require('compression');
const bodyParser = require('body-parser');
const history = require('connect-history-api-fallback');
const http = require('http');

if (process.env.NODE_ENV === 'test' || process.env.CRASH_ON_UNHANDLED) {
  process.on('unhandledRejection', (reason, promise) => {
    console.error(new Date().toJSON(), 'Kikoeru log: Unhandled rejection at ', promise, `reason: ${reason}`);
    console.error('Crashing the process because of NODE_ENV or CRASH_ON_UNHANDLED settings');
    process.exit(1)
  })
}

const { initApp }= require('./database/init');
const initSocket = require('./socket');
const { config } = require('./config');
const { loadRuntimeSettings } = require('./settings');
const scanScheduler = require('./state/scanScheduler');
const passwordReset = require('./routes/passwordReset');
const api = require('./api');
const app = express();

const resetMode = passwordReset.isResetMode();

if (config.behindProxy) {
  // The loopback proxy must set X-Forwarded-For.
  app.set('trust proxy', 'loopback')
}

if (config.enableGzip) {
  app.use(compression());
}

app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());

if (resetMode) {
  app.use(passwordReset.router);
} else {
  app.use(history({
      // Keep API requests out of the SPA fallback.
    rewrites: [
      {
        from: /^\/api\/.*$/,
        to: context => context.parsedUrl.path
      }
    ]
  }));
  api(app);

  app.use(express.static(path.join(__dirname, './dist')));
}

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.name === 'UnauthorizedError') { 
    res.set("WWW-Authenticate", "Bearer realm=\"Authorization Required\"");
    res.status(401).send({ error: err.message });
  } else if (err.code === 'SQLITE_ERROR') {
    if (err.message.indexOf('no such table') !== -1) {
      res.status(500).send({ error: '数据库结构尚未建立，请先执行扫描.'});
    }
  } else {
    console.error(new Date().toJSON(), 'Kikoeru log:', err);
    if (process.env.NODE_ENV === 'production' || config.production) {
      res.status(500).send({ error: '服务器错误' });
    } else {
      res.status(500).send({ error: err.message || err });
    }
  }
});

const server = http.createServer(app);

const initializeAndListen = async () => {
  await initApp();
  if (!resetMode) {
    await loadRuntimeSettings();
  }

  if (!resetMode) {
    initSocket(server);
    await scanScheduler.start();
  }

  const listenPort = process.env.PORT || config.listenPort || 8888;
  const localOnly = config.blockRemoteConnection;

  localOnly ? server.listen(listenPort, 'localhost') : server.listen(listenPort)

  server.on('listening', () => {
    console.log('Express server started on port %s at %s', server.address().port, server.address().address);
    if (resetMode) {
      passwordReset.printResetInstructions(server.address().port);
    }
  })

};

initializeAndListen().catch(err => {
  console.error('应用初始化失败:', err);
  process.exit(1);
});
