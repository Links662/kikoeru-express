const {
  classifyOperationOutcome,
  parseWorkOperationPlan
} = require('./contracts');
const { runMetadataOperation } = require('./metadataOperation');
const { runSubtitleOperation } = require('./subtitleOperation');
const { runCoverOperation } = require('./coverOperation');
const reporter = require('./reporter');

const OPERATION_LABELS = Object.freeze({
  metadata: '元数据',
  subtitle: '字幕',
  cover: '封面'
});

const getTaskResult = (outcomes) => {
  if (outcomes.includes('failed')) return 'failed';
  if (outcomes.includes('blocked')) return 'blocked';
  if (outcomes.every(result => result === 'skipped')) return 'skipped';
  return 'updated';
};

const createLibrarySingleProc = ({
  metadataOperation = runMetadataOperation,
  subtitleOperation = runSubtitleOperation,
  coverOperation = runCoverOperation,
  output = reporter
} = {}) => async (work, plan, context = {}) => {
  const operationPlan = parseWorkOperationPlan(plan);
  const enabledOperations = Object.keys(operationPlan)
    .filter(name => operationPlan[name] !== false);
  const outcomes = {};

  if (enabledOperations.length === 0) {
    return { workId: work.id, outcomes };
  }

  output.startTask(work.id);

  const execute = async (name, operation, mode) => {
    try {
      const result = await operation(work, mode, context);
      classifyOperationOutcome(result);
      outcomes[name] = result;
      return result;
    } catch (err) {
      output.forWork(work.id).error(
        `${OPERATION_LABELS[name] || name}操作失败: ${err.message}`
      );
      outcomes[name] = 'failed';
      return 'failed';
    }
  };

  let metadataResult;
  if (
    operationPlan.metadata === 'refresh'
    && context.metadataState
    && context.metadataState.blocked
  ) {
    outcomes.metadata = 'blocked';
    metadataResult = 'blocked';
  } else if (operationPlan.metadata !== false) {
    metadataResult = await execute(
      'metadata',
      metadataOperation,
      operationPlan.metadata
    );
    if (
      metadataResult === 'blocked'
      && context.metadataState
    ) {
      context.metadataState.blocked = true;
    }
  }

  if (
    operationPlan.metadata === 'import'
    && metadataResult === 'failed'
  ) {
    output.finishTask(work.id, 'failed');
    return { workId: work.id, outcomes };
  }

  if (operationPlan.subtitle !== false) {
    await execute('subtitle', subtitleOperation, operationPlan.subtitle);
  }
  if (operationPlan.cover !== false) {
    await execute('cover', coverOperation, operationPlan.cover);
  }

  const outcomeList = Object.values(outcomes);
  const taskResult = getTaskResult(outcomeList);
  output.finishTask(work.id, taskResult);

  return { workId: work.id, outcomes };
};

const singleProc = createLibrarySingleProc();

module.exports = {
  createLibrarySingleProc,
  singleProc
};
