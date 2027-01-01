const SCAN_EVENTS = Object.freeze({
  SCAN_STATE: 'SCAN_STATE',
  ON_SCANNER_PAGE: 'ON_SCANNER_PAGE',
  KILL_SCAN_PROCESS: 'KILL_SCAN_PROCESS',
  SCAN_AUTOMATION_UPDATED: 'SCAN_AUTOMATION_UPDATED',
  SCAN_AUTOMATIONS_CHANGED: 'SCAN_AUTOMATIONS_CHANGED'
});

const toScanLogDto = log => ({
  id: log.id,
  timestamp: log.timestamp,
  level: log.level,
  type: log.type,
  ...(log.workId == null ? {} : { work_id: log.workId }),
  message: log.message
});

const toScanWorkDto = work => ({
  work_id: work.workId,
  result: work.result,
  logs: work.logs.map(toScanLogDto)
});

const toScanResultDto = result => ({
  work_id: result.workId,
  result: result.result,
  count: result.count,
  log: toScanLogDto(result.log)
});

const toScanTaskDto = task => ({
  id: task.id,
  kind: task.kind,
  source: {
    type: task.source.type,
    ...(task.source.type === 'automation' ? { automation_id: task.source.automationId } : {})
  },
  status: task.status,
  queued_at: task.queuedAt,
  started_at: task.startedAt,
  finished_at: task.finishedAt,
  phase: task.phase,
  tasks: task.tasks.map(toScanWorkDto),
  failed_tasks: task.failedTasks.map(toScanWorkDto),
  completed_tasks: task.completedTasks.map(toScanWorkDto),
  main_logs: task.mainLogs.map(toScanLogDto),
  results: task.results.map(toScanResultDto),
  summary: task.summary ? {
    stages: task.summary.stages.map(({ stage, succeeded, skipped, failed, pending }) => ({
      stage: stage === 'tagTranslations' ? 'tag_translations' : stage,
      succeeded, skipped, failed, pending
    }))
  } : null
});

const toScanStateDto = ({ revision, currentTask, queue, counters }) => ({
  revision,
  current_task: currentTask ? toScanTaskDto(currentTask) : null,
  queue: queue.map(toScanTaskDto),
  counters: {
    completed: counters.completed,
    running: counters.running,
    failed: counters.failed,
    skipped: counters.skipped,
    blocked: counters.blocked,
    total: counters.total
  }
});

const toScanLogFileDto = ({ filename, date, size, updatedAt }) => ({ filename, date, size, updated_at: updatedAt });

const toAutomationDto = automation => ({
  id: automation.id,
  type: automation.type,
  cron_expression: automation.cronExpression,
  enabled: automation.enabled,
  last_triggered_at: automation.lastTriggeredAt,
  last_trigger_status: automation.lastTriggerStatus,
  created_at: automation.createdAt,
  updated_at: automation.updatedAt,
  next_run_at: automation.nextRunAt,
  next_run_label: automation.nextRunLabel,
  last_triggered_label: automation.lastTriggeredLabel,
  schedule_error: automation.scheduleError
});

const fromAutomationDto = ({ type, cron_expression: cronExpression, enabled }) => ({
  ...(type === undefined ? {} : { type }),
  ...(cronExpression === undefined ? {} : { cronExpression }),
  ...(enabled === undefined ? {} : { enabled })
});

const toAutomationUpdateDto = ({ automationId, status, triggeredAt }) => ({
  automation_id: automationId,
  status,
  triggered_at: triggeredAt
});

module.exports = {
  SCAN_EVENTS,
  toScanStateDto,
  toScanLogFileDto,
  toAutomationDto,
  fromAutomationDto,
  toAutomationUpdateDto
};
