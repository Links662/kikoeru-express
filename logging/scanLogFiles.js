const fs = require('fs');
const path = require('path');
const { config } = require('../config');

const DAILY_SCAN_LOG_PATTERN = /^(\d{4})(\d{2})(\d{2})\.log$/;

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

const createScanLogFilename = ({ date = new Date() } = {}) => {
  const logDate = new Date(date);
  if (Number.isNaN(logDate.getTime())) {
    throw new Error('日志日期无效，无法创建日志文件名.');
  }

  return [
    logDate.getFullYear(),
    pad(logDate.getMonth() + 1),
    pad(logDate.getDate())
  ].join('') + '.log';
};

const parseScanLogFilename = filename => {
  const match = DAILY_SCAN_LOG_PATTERN.exec(filename);
  if (!match) return null;

  const [
    ,
    year,
    month,
    day
  ] = match;
  const date = new Date(
    Number(year),
    Number(month) - 1,
    Number(day)
  );
  if (
    date.getFullYear() !== Number(year) ||
    date.getMonth() !== Number(month) - 1 ||
    date.getDate() !== Number(day)
  ) {
    return null;
  }

  return {
    filename,
    date: `${year}-${month}-${day}`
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
