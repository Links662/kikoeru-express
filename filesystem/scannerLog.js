const LOG_TYPES = Object.freeze({
  section: 'section',
  entry: 'entry',
  summary: 'summary'
});

const LOG_INDENT = Object.freeze({
  section: 0,
  summary: 0,
  entry: 1
});

const LOG_LEVELS = new Set(['info', 'success', 'warn', 'error']);
const CONSOLE_MARKERS = Object.freeze({
  section: '▶',
  summary: '●',
  entry: '–'
});

let logSequence = 0;

const normalizeLogMessage = (message) => {
  const text = String(message).trimEnd();
  if (!text || text.endsWith('...') || /\.[A-Za-z0-9]{1,10}$/.test(text)) {
    return text;
  }
  return text.replace(/[。.]+$/, '');
};

const createLog = (message, {
  level = 'info',
  type = LOG_TYPES.entry,
  workId = null
} = {}) => {
  const normalizedLevel = LOG_LEVELS.has(level) ? level : 'info';
  const normalizedType = Object.prototype.hasOwnProperty.call(LOG_TYPES, type)
    ? type
    : LOG_TYPES.entry;
  const parsedWorkId = workId == null ? null : Number(workId);
  const normalizedWorkId = Number.isFinite(parsedWorkId) ? parsedWorkId : null;
  const normalizedMessage = String(message).trimEnd();

  return {
    id: ++logSequence,
    timestamp: Date.now(),
    level: normalizedLevel,
    type: normalizedType,
    ...(normalizedWorkId == null ? {} : { workId: normalizedWorkId }),
    message: normalizeLogMessage(normalizedMessage)
  };
};

const formatConsoleLog = (log) => {
  const levelMarker = {
    success: '✓',
    warn: '!',
    error: '✕'
  }[log.level];
  const marker = levelMarker || CONSOLE_MARKERS[log.type] || CONSOLE_MARKERS.entry;
  return `${'  '.repeat(LOG_INDENT[log.type] || 0)}${marker} ${log.message}`;
};

const formatLogTimestamp = timestamp => {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '---- -- -- --:--:--';

  const pad = value => String(value).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate())
  ].join('-') +
    ` ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

const formatTextLog = log => (
  `${formatLogTimestamp(log.timestamp)} [${log.level.toUpperCase()}] ${log.message}`
);

module.exports = {
  LOG_INDENT,
  LOG_TYPES,
  createLog,
  formatConsoleLog,
  formatTextLog
};
