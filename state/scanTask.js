const { SCAN_KINDS } = require('./scanDefinitions');

const SCAN_TASK_STATUS = Object.freeze({
  queued: 'queued',
  running: 'running',
  stopping: 'stopping',
  finished: 'finished',
  error: 'error',
  terminated: 'terminated'
});

const SCAN_TASK_SOURCE = Object.freeze({
  manual: 'manual',
  automation: 'automation'
});

const SCAN_TASK_START_RESULT = Object.freeze({
  started: 'started',
  queued: 'queued',
  rejectedBusy: 'rejected_busy',
  skippedDuplicate: 'skipped_duplicate',
  skippedStopping: 'skipped_stopping'
});

const SCAN_TASK_STATUS_VALUES = Object.freeze(
  Object.values(SCAN_TASK_STATUS)
);

/**
 * @typedef {'scan'|'update'|'tags'} ScanKind
 * @typedef {{ type: 'manual' }} ManualScanSource
 * @typedef {{ type: 'automation', automationId: number }} AutomationScanSource
 * @typedef {ManualScanSource|AutomationScanSource} ScanTaskSource
 * @typedef {'started'|'queued'|'rejected_busy'|'skipped_duplicate'|'skipped_stopping'} ScanTaskStartResult
 *
 * @typedef {object} ScanTask
 * @property {number|null} id
 * @property {ScanKind} kind
 * @property {ScanTaskSource} source
 * @property {'queued'|'running'|'stopping'|'finished'|'error'|'terminated'} status
 * @property {string|null} queuedAt
 * @property {string|null} startedAt
 * @property {string|null} finishedAt
 * @property {string|null} phase
 * @property {Array<object>} tasks
 * @property {Array<object>} failedTasks
 * @property {Array<object>} completedTasks
 * @property {Array<object>} mainLogs
 * @property {Array<object>} results
 * @property {import('../filesystem/scanner/contracts').ScanTaskSummary|null} summary
 */

const assertScanKind = (kind) => {
  if (!SCAN_KINDS.includes(kind)) {
    throw new Error(`未知扫描类型: ${kind}`);
  }
  return kind;
};

const normalizeScanSource = (source) => {
  if (source && source.type === SCAN_TASK_SOURCE.automation) {
    return {
      type: SCAN_TASK_SOURCE.automation,
      automationId: source.automationId
    };
  }
  return { type: SCAN_TASK_SOURCE.manual };
};

const assertTaskStatus = (status) => {
  if (!SCAN_TASK_STATUS_VALUES.includes(status)) {
    throw new Error(`未知扫描任务状态: ${status}`);
  }
  return status;
};

/**
 * @param {Partial<ScanTask> & Pick<ScanTask, 'kind'>} input
 * @returns {ScanTask}
 */
const createScanTask = (input) => ({
  id: input.id === undefined ? null : input.id,
  kind: assertScanKind(input.kind),
  source: normalizeScanSource(input.source),
  status: assertTaskStatus(input.status || SCAN_TASK_STATUS.queued),
  queuedAt: input.queuedAt || null,
  startedAt: input.startedAt || null,
  finishedAt: input.finishedAt || null,
  phase: input.phase || null,
  tasks: Array.isArray(input.tasks) ? input.tasks : [],
  failedTasks: Array.isArray(input.failedTasks) ? input.failedTasks : [],
  completedTasks: Array.isArray(input.completedTasks) ? input.completedTasks : [],
  mainLogs: Array.isArray(input.mainLogs) ? input.mainLogs : [],
  results: Array.isArray(input.results) ? input.results : [],
  summary: input.summary || null
});

const cloneScanTask = (task) => ({
  ...task,
  source: { ...task.source },
  tasks: task.tasks.slice(),
  failedTasks: task.failedTasks.slice(),
  completedTasks: task.completedTasks.slice(),
  mainLogs: task.mainLogs.slice(),
  results: task.results.slice()
});

const startScanTask = (task, startedAt) => createScanTask({
  ...task,
  status: SCAN_TASK_STATUS.running,
  startedAt,
  finishedAt: null,
  phase: null,
  tasks: [],
  failedTasks: [],
  completedTasks: [],
  mainLogs: [],
  results: [],
  summary: null
});

module.exports = {
  SCAN_TASK_SOURCE,
  SCAN_TASK_START_RESULT,
  SCAN_TASK_STATUS,
  assertScanKind,
  cloneScanTask,
  createScanTask,
  normalizeScanSource,
  startScanTask
};
