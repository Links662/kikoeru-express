const {
  SCAN_TASK_STATUS,
  cloneScanTask,
  startScanTask
} = require('./scanTask');

/**
 * @typedef {object} ScanCounters
 * @property {number} completed
 * @property {number} running
 * @property {number} failed
 * @property {number} skipped
 * @property {number} blocked
 * @property {number|null} total
 */

/**
 * @typedef {object} ScanQueueState
 * @property {number} revision
 * @property {import('./scanTask').ScanTask[]} tasks
 */

/**
 * @typedef {object} ScanState
 * @property {number} revision
 * @property {import('./scanTask').ScanTask|null} currentTask
 * @property {import('./scanTask').ScanTask[]} queue
 * @property {ScanCounters} counters
 */

const createScanCounters = () => ({
  completed: 0,
  running: 0,
  failed: 0,
  skipped: 0,
  blocked: 0,
  total: null
});

const calculateCounters = (task) => {
  if (!task) return createScanCounters();

  const results = task.results;
  return {
    completed: results.length,
    running: task.tasks.length,
    failed: results.filter(result => result.result === 'failed').length,
    skipped: results.filter(result => result.result === 'skipped').length,
    blocked: results.filter(result => result.result === 'blocked').length,
    total: null
  };
};

const getLatestPhase = (logs) => {
  const safeLogs = Array.isArray(logs) ? logs : [];
  for (let index = safeLogs.length - 1; index >= 0; index -= 1) {
    if (safeLogs[index].type === 'section') return safeLogs[index].message;
  }
  return null;
};

/**
 * @returns {ScanQueueState}
 */
const createScanQueueState = () => ({
  revision: 0,
  tasks: []
});

const getCurrentTask = queue => queue.tasks[0] || null;

const withTasks = (queue, tasks) => ({
  revision: queue.revision + 1,
  tasks
});

const replaceCurrentTask = (queue, task) => withTasks(queue, [task]);

const appendWaitingTask = (queue, task) => withTasks(
  queue,
  [...queue.tasks, task]
);

const applyCurrentTaskEvent = (
  queue,
  event,
  payload = {},
  now = () => new Date().toISOString()
) => {
  const current = getCurrentTask(queue);
  if (!current) return queue;

  let next = current;
  switch (event) {
    case 'SCAN_TASKS':
      next = { ...current, tasks: payload.tasks };
      break;
    case 'SCAN_FAILED_TASKS':
      next = { ...current, failedTasks: payload.failedTasks };
      break;
    case 'SCAN_COMPLETED_TASKS':
      next = { ...current, completedTasks: payload.completedTasks };
      break;
    case 'SCAN_MAIN_LOGS':
      next = {
        ...current,
        mainLogs: payload.mainLogs,
        phase: getLatestPhase(payload.mainLogs)
      };
      break;
    case 'SCAN_RESULTS':
      next = { ...current, results: payload.results };
      break;
    case 'SCAN_INIT_STATE':
      next = {
        ...current,
        status: SCAN_TASK_STATUS.running,
        tasks: payload.tasks,
        failedTasks: payload.failedTasks,
        completedTasks: payload.completedTasks,
        mainLogs: payload.mainLogs,
        results: payload.results,
        phase: getLatestPhase(payload.mainLogs)
      };
      break;
    case 'SCAN_FINISHED':
      next = {
        ...current,
        summary: payload.summary,
        status: SCAN_TASK_STATUS.finished,
        finishedAt: now()
      };
      break;
    case 'SCAN_ERROR':
      next = {
        ...current,
        status: SCAN_TASK_STATUS.error,
        finishedAt: now()
      };
      break;
    default:
      return queue;
  }

  return withTasks(queue, [next, ...queue.tasks.slice(1)]);
};

const stopCurrentTask = (queue) => {
  const current = getCurrentTask(queue);
  if (!current) return queue;

  return withTasks(queue, [
    {
      ...current,
      status: SCAN_TASK_STATUS.stopping
    },
    ...queue.tasks.slice(1)
  ]);
};

const terminateCurrentTask = (
  queue,
  finishedAt = new Date().toISOString()
) => {
  const current = getCurrentTask(queue);
  if (!current) return queue;

  return withTasks(queue, [
    {
      ...current,
      status: SCAN_TASK_STATUS.terminated,
      finishedAt
    },
    ...queue.tasks.slice(1)
  ]);
};

const promoteNextTask = (
  queue,
  startedAt = new Date().toISOString()
) => {
  if (queue.tasks.length <= 1) {
    return { queue, task: null };
  }

  const waiting = queue.tasks.slice(1);
  const task = startScanTask(waiting[0], startedAt);
  return {
    queue: withTasks(queue, [task, ...waiting.slice(1)]),
    task
  };
};

/**
 * @param {ScanQueueState} queue
 * @returns {ScanState}
 */
const getScanState = (queue) => {
  const current = getCurrentTask(queue);
  return {
    revision: queue.revision,
    currentTask: current ? cloneScanTask(current) : null,
    queue: queue.tasks.slice(1).map(cloneScanTask),
    counters: calculateCounters(current)
  };
};

module.exports = {
  appendWaitingTask,
  applyCurrentTaskEvent,
  createScanQueueState,
  getCurrentTask,
  getScanState,
  promoteNextTask,
  replaceCurrentTask,
  stopCurrentTask,
  terminateCurrentTask
};
