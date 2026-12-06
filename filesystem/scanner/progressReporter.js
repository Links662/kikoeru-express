const { formatRJLabel } = require('../../utils/workId');
const {
  createLog,
  formatConsoleLog,
  formatTextLog
} = require('../scannerLog');

const RESULT_LOG_META = Object.freeze({
  added: { level: 'success', message: '添加成功' },
  repaired: { level: 'success', message: '封面修复成功' },
  upgraded: { level: 'success', message: '封面升级成功' },
  updated: { level: 'success', message: '更新成功' },
  delisted: { level: 'warn', message: '作品已下架，跳过后续刷新' },
  blocked: { level: 'warn', message: 'DLsite 请求受限，刷新已暂停' },
  failed: { level: 'error', message: '处理失败' }
});

const defaultSend = typeof process.send === 'function'
  ? payload => process.send(payload)
  : () => {};

const writeConsoleLog = (output, log) => {
  let method = 'log';
  if (log.level === 'error') {
    method = 'error';
  } else if (log.level === 'warn') {
    method = 'warn';
  }
  output[method](formatConsoleLog(log));
};

const SUMMARY_STAGE_LABELS = Object.freeze({
  scan: '本地扫描',
  tags: '标签扫描',
  tagTranslations: '标签翻译补齐',
  metadata: '元数据',
  subtitle: '字幕',
  cover: '封面'
});

const SUMMARY_COUNT_LABELS = Object.freeze({
  succeeded: '成功',
  skipped: '跳过',
  failed: '失败',
  pending: '暂停'
});

const formatStageSummary = stage => {
  const stageLabel = SUMMARY_STAGE_LABELS[stage.stage] || stage.stage;
  const countLabels = stage.stage === 'scan'
    ? { ...SUMMARY_COUNT_LABELS, succeeded: '新增' }
    : SUMMARY_COUNT_LABELS;
  const counts = Object.keys(SUMMARY_COUNT_LABELS)
    .filter(key => stage[key] > 0)
    .map(key => `${countLabels[key]} ${stage[key]}`);
  return `${stageLabel}: ${counts.length ? counts.join('，') : '无变化'}`;
};

const formatScanSummary = summary => (
  summary.stages.map(formatStageSummary).join('；') + '.'
);

const getScanSummaryLevel = summary => (
  summary.stages.some(stage => stage.failed || stage.pending)
    ? 'warn'
    : 'success'
);

const createProgressReporter = ({
  send = defaultSend,
  output = console,
  logWriter = null
} = {}) => {
  const tasks = [];
  const failedTasks = [];
  const completedTasks = [];
  const mainLogs = [];
  const results = [];

  const emit = (event, payload) => send({ event, payload });

  const getTask = workId => (
    tasks.find(task => task.workId === Number(workId))
  );

  const emitTasks = () => {
    emit('SCAN_TASKS', { tasks });
  };

  const emitFailedTasks = () => {
    emit('SCAN_FAILED_TASKS', { failedTasks });
  };

  const createAndWriteLog = (message, options = {}) => {
    const log = createLog(message, options);
    writeConsoleLog(output, log);
    if (logWriter) logWriter.write(`${formatTextLog(log)}\n`);
    return log;
  };

  const main = (message, options = {}) => {
    const log = createAndWriteLog(message, options);
    mainLogs.push(log);
    emit('SCAN_MAIN_LOGS', { mainLogs });
    return log;
  };

  const startTask = (workId) => {
    const existing = getTask(workId);
    if (existing) return existing;

    const task = {
      workId: Number(workId),
      result: null,
      logs: []
    };
    tasks.push(task);
    return task;
  };

  const removeTask = (workId) => {
    const index = tasks.findIndex(task => task.workId === Number(workId));
    if (index === -1) return null;

    const task = tasks.splice(index, 1)[0];
    emitTasks();

    if (task.result === 'failed') {
      failedTasks.push(task);
      emitFailedTasks();
    } else {
      completedTasks.push(task);
      emit('SCAN_COMPLETED_TASKS', { completedTasks });
    }
    return task;
  };

  const finishTask = (workId, result) => {
    const task = getTask(workId);
    if (task) task.result = result;
    return removeTask(workId);
  };

  const task = (message, workId, options = {}) => {
    const log = createAndWriteLog(message, {
      ...options,
      workId
    });
    const activeTask = getTask(workId) || startTask(workId);
    activeTask.logs.push(log);
    emitTasks();
    return log;
  };

  const consoleOnly = (message, options = {}) => (
    createAndWriteLog(message, options)
  );

  const recordResult = (workId, result, count, detail = null) => {
    const meta = RESULT_LOG_META[result] || RESULT_LOG_META.failed;
    const message = detail || meta.message;
    const log = createAndWriteLog(`[${formatRJLabel(workId)}] ${message}`, {
      level: meta.level,
      type: 'entry',
      workId
    });

    results.push({
      workId: Number(workId),
      result,
      count,
      log
    });
    emit('SCAN_RESULTS', { results });
    return log;
  };

  const forWork = (workId) => {
    const label = formatRJLabel(workId);
    const withLabel = message => `[${label}] ${message}`;

    const taskWith = (message, options = {}) => (
      task(withLabel(message), workId, options)
    );

    return {
      progress: (message, options = {}) => taskWith(message, {
        type: 'entry',
        ...options
      }),
      detail: (message, options = {}) => taskWith(message, {
        type: 'entry',
        ...options
      }),
      warn: (message, options = {}) => taskWith(message, {
        level: 'warn',
        type: 'entry',
        ...options
      }),
      error: (message, options = {}) => taskWith(message, {
        level: 'error',
        type: 'entry',
        ...options
      }),
      console: (message, options = {}) => (
        consoleOnly(withLabel(message), {
          ...options,
          workId
        })
      )
    };
  };

  const initState = () => {
    emit('SCAN_INIT_STATE', {
      tasks,
      failedTasks,
      completedTasks,
      mainLogs,
      results
    });
  };

  const finish = (summary) => {
    main('执行结果', { type: 'section' });
    const message = formatScanSummary(summary);
    const level = getScanSummaryLevel(summary);
    const log = main(message, {
      level,
      type: 'summary'
    });
    emit('SCAN_FINISHED', { summary });
    return log;
  };

  const close = async () => {
    if (logWriter) await logWriter.close();
  };

  return {
    main,
    forWork,
    startTask,
    finishTask,
    recordResult,
    initState,
    finish,
    close
  };
};

module.exports = { createProgressReporter };
