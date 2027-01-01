const childProcess = require('child_process');
const path = require('path');
const {
  createScanLogFilename,
  ensureScanLogDir
} = require('../logging/scanLogFiles');
const { SCANNER_ENTRY } = require('./scanDefinitions');
const { SCAN_EVENTS, toScanStateDto } = require('../utils/scanDto');
const {
  SCAN_TASK_SOURCE,
  SCAN_TASK_START_RESULT,
  SCAN_TASK_STATUS,
  assertScanKind,
  createScanTask,
  normalizeScanSource,
  startScanTask
} = require('./scanTask');
const {
  appendWaitingTask,
  applyCurrentTaskEvent,
  createScanQueueState,
  getCurrentTask,
  getScanState,
  promoteNextTask,
  replaceCurrentTask,
  stopCurrentTask,
  terminateCurrentTask
} = require('./scanQueue');

/**
 * 扫描子进程的唯一状态源。
 *
 * queue.tasks[0] 是当前或最近一次任务，后续元素是等待任务。
 * 对外状态始终由这条队列生成，不单独保存快照。
 */
const createScannerState = (options = {}) => {
  const fork = options.fork || childProcess.fork;
  const now = options.now || (() => new Date().toISOString());
  const output = options.console || console;
  const createLogFilePath = options.createLogFilePath || (task => {
    const logDir = ensureScanLogDir();
    return path.join(logDir, createScanLogFilename({
      date: task.startedAt
    }));
  });

  let scanner = null;
  let stopping = false;
  let nextTaskId = 1;
  let queue = createScanQueueState();

  const listeners = [];

  const onEvent = (handler) => {
    listeners.push(handler);
  };

  const notify = (event, payload) => {
    listeners.forEach((handler) => {
      handler(event, payload);
    });
  };

  const publishState = () => {
    notify(SCAN_EVENTS.SCAN_STATE, getScanState(queue));
  };

  const createQueuedTask = (kind, source) => {
    const task = createScanTask({
      id: nextTaskId,
      kind,
      source,
      status: SCAN_TASK_STATUS.queued,
      queuedAt: now()
    });
    nextTaskId += 1;
    return task;
  };

  const markCurrentError = () => {
    const current = getCurrentTask(queue);
    if (
      !current ||
      current.status === SCAN_TASK_STATUS.finished ||
      current.status === SCAN_TASK_STATUS.error ||
      current.status === SCAN_TASK_STATUS.terminated
    ) {
      return false;
    }

    queue = applyCurrentTaskEvent(queue, 'SCAN_ERROR', {}, now);
    publishState();
    return true;
  };

  const launchWorker = (task) => {
    let logFilePath = null;
    try {
      logFilePath = createLogFilePath(task);
    } catch (err) {
      output.error(`创建扫描日志文件失败（${task.kind} #${task.id}）:`, err);
    }

    const worker = fork(SCANNER_ENTRY[task.kind], [], {
      silent: false,
      env: {
        ...process.env,
        KIKOERU_SCAN_WORKER: '1',
        ...(logFilePath ? { KIKOERU_SCAN_LOG_FILE: logFilePath } : {})
      }
    });
    scanner = worker;
    stopping = false;

    let finalized = false;
    const finalize = (failed = false) => {
      if (finalized) return;
      finalized = true;
      if (scanner === worker) scanner = null;

      if (stopping) {
        stopping = false;
        queue = terminateCurrentTask(queue, now());
        publishState();
      } else {
        if (failed) {
          markCurrentError();
        } else {
          const current = getCurrentTask(queue);
          if (
            current &&
            current.status === SCAN_TASK_STATUS.running
          ) {
            markCurrentError();
          }
        }
      }

      promoteAndLaunchNextTask();
    };

    worker.on('exit', (code) => {
      if (scanner === worker) finalize(code !== 0);
    });

    worker.on('error', (err) => {
      output.error(`扫描 worker 运行失败（${task.kind} #${task.id}）:`, err);
      if (scanner === worker) finalize(true);
    });

    worker.on('message', (message) => {
      if (
        finalized ||
        scanner !== worker ||
        !message ||
        !message.event
      ) {
        return;
      }

      queue = applyCurrentTaskEvent(
        queue,
        message.event,
        message.payload,
        now
      );
      publishState();
    });
  };

  const promoteAndLaunchNextTask = () => {
    let promoted = promoteNextTask(queue, now());
      while (promoted.task) {
        queue = promoted.queue;
        try {
          launchWorker(promoted.task);
          publishState();
          return;
        } catch (err) {
          output.error(`启动扫描 worker 失败（${promoted.task.kind} #${promoted.task.id}）:`, err);
          markCurrentError();
          promoted = promoteNextTask(queue, now());
        }
      }
  };

  const startCurrentTask = (task) => {
    const running = startScanTask(task, now());
    queue = replaceCurrentTask(queue, running);
    try {
      launchWorker(running);
    } catch (err) {
      markCurrentError();
      throw err;
    }
    publishState();
    return running;
  };

  /**
   * 忙碌时手动和自动任务都按类型排队，同一类型只保留一项。
   */
  const startScan = (kind, source = { type: SCAN_TASK_SOURCE.manual }) => {
    assertScanKind(kind);
    const normalizedSource = normalizeScanSource(source);
    if (!scanner) {
      startCurrentTask(createQueuedTask(kind, normalizedSource));
      return SCAN_TASK_START_RESULT.started;
    }

    if (stopping) {
      return SCAN_TASK_START_RESULT.skippedStopping;
    }
    const current = getCurrentTask(queue);
    const currentIsActive = current && (
      current.kind === kind &&
      (
        current.status === SCAN_TASK_STATUS.running ||
        current.status === SCAN_TASK_STATUS.stopping
      )
    );
    if (
      currentIsActive ||
      queue.tasks.slice(1).some(task => task.kind === kind)
    ) {
      return SCAN_TASK_START_RESULT.skippedDuplicate;
    }

    queue = appendWaitingTask(
      queue,
      createQueuedTask(kind, normalizedSource)
    );
    publishState();
    return SCAN_TASK_START_RESULT.queued;
  };

  const killScan = () => {
    const current = getCurrentTask(queue);
    if (
      !scanner ||
      !current ||
      current.status !== SCAN_TASK_STATUS.running
    ) {
      return false;
    }

    queue = stopCurrentTask(queue);
    stopping = true;
    publishState();

    try {
      scanner.send({ exit: 1 });
    } catch (err) {
      output.error(`向扫描 worker 发送终止指令失败（${current.kind} #${current.id}）:`, err);
      if (scanner) scanner.kill();
      scanner = null;
      stopping = false;
      queue = terminateCurrentTask(queue, now());
      publishState();
      promoteAndLaunchNextTask();
    }
    return true;
  };

  const requestInitState = () => {
    if (!scanner) return false;

    scanner.send({ emit: 'SCAN_INIT_STATE' });
    return true;
  };

  return {
    onEvent,
    onPublicState: handler => onEvent((_event, state) => handler(toScanStateDto(state))),
    getPublicState: () => toScanStateDto(getScanState(queue)),
    startScan,
    killScan,
    requestInitState,
    getState: () => getScanState(queue)
  };
};

const scannerState = createScannerState();

module.exports = scannerState;
module.exports.createScannerState = createScannerState;
