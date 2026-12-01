const fs = require('fs');
const path = require('path');
const { config } = require('../config');

const SCAN_LOG_PATTERN = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(scan|update|tags)-(\d+)\.log$/;

const pad = value => String(value).padStart(2, '0');

const getLogRoot = () => (
  path.resolve(config.logFolderDir)
);

const getScanLogDir = () => getLogRoot();

const ensureScanLogDir = (logDir = getScanLogDir()) => {
  const resolved = path.resolve(logDir);
  fs.mkdirSync(resolved, { recursive: true });
  fs.accessSync(resolved, fs.constants.W_OK);
  return resolved;
};

const createScanLogFilename = ({
  startedAt = new Date(),
  kind,
  taskId
}) => {
  const date = new Date(startedAt);
  if (Number.isNaN(date.getTime())) {
    throw new Error('扫描开始时间无效，无法创建日志文件名.');
  }
  if (!['scan', 'update', 'tags'].includes(kind)) {
    throw new Error(`未知扫描类型，无法创建日志文件名: ${kind}`);
  }

  const taskPart = Number.isSafeInteger(Number(taskId)) ? Number(taskId) : 0;
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate())
  ].join('') +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}` +
    `-${kind}-${taskPart}.log`;
};

const parseScanLogFilename = filename => {
  const match = SCAN_LOG_PATTERN.exec(filename);
  if (!match) return null;

  const [
    ,
    year,
    month,
    day,
    hour,
    minute,
    second,
    kind,
    taskId
  ] = match;
  const startedAt = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second)
  );

  return {
    filename,
    kind,
    taskId: Number(taskId),
    startedAt: startedAt.toISOString()
  };
};

const resolveScanLogFile = filename => {
  const parsed = parseScanLogFilename(filename);
  if (!parsed) {
    const error = new Error('扫描日志文件名无效.');
    error.status = 400;
    throw error;
  }

  return path.join(getScanLogDir(), parsed.filename);
};

const listScanLogs = async () => {
  const logDir = ensureScanLogDir();
  const entries = await fs.promises.readdir(logDir, { withFileTypes: true });
  const logs = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const parsed = parseScanLogFilename(entry.name);
    if (!parsed) continue;

    let stat;
    try {
      stat = await fs.promises.stat(path.join(logDir, entry.name));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }

    logs.push({
      ...parsed,
      size: stat.size,
      updatedAt: stat.mtime.toISOString()
    });
  }

  return logs.sort((left, right) => (
    right.filename.localeCompare(left.filename)
  ));
};

const readScanLog = async filename => {
  const filePath = resolveScanLogFile(filename);
  try {
    const stat = await fs.promises.lstat(filePath);
    if (!stat.isFile()) {
      const error = new Error('扫描日志不存在.');
      error.status = 404;
      throw error;
    }
    return await fs.promises.readFile(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      error.status = 404;
      error.message = '扫描日志不存在.';
    }
    throw error;
  }
};

/**
 * 扫描日志写入失败不能中断扫描本身；调用方可通过 onError 补充错误信息。
 */
const createScanLogWriter = (filePath, { onError = () => {} } = {}) => {
  if (!filePath) {
    return {
      write: () => {},
      close: async () => {}
    };
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const stream = fs.createWriteStream(filePath, {
    flags: 'a',
    encoding: 'utf8'
  });
  let closed = false;
  let failure = null;

  stream.on('error', error => {
    if (failure) return;
    failure = error;
    onError(error);
  });

  return {
    write: content => {
      if (closed || failure) return;
      stream.write(content);
    },
    close: () => {
      if (closed) return Promise.resolve();
      closed = true;
      if (failure) return Promise.resolve();

      return new Promise(resolve => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        stream.once('error', finish);
        stream.end(finish);
      });
    }
  };
};

module.exports = {
  createScanLogFilename,
  createScanLogWriter,
  ensureScanLogDir,
  getScanLogDir,
  listScanLogs,
  parseScanLogFilename,
  readScanLog,
  resolveScanLogFile
};
