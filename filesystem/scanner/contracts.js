const { SCAN_TASK_STAGES } = require('../../state/scanDefinitions');

/**
 * @typedef {Object} ScanStageResult
 * @property {string} stage
 * @property {number} succeeded 成功完成的数量
 * @property {number} skipped 无需处理的数量
 * @property {number} failed 失败的数量
 * @property {number} pending 因全局暂停而未处理的数量
 */

/**
 * @typedef {Object} ScanTaskSummary
 * @property {ScanStageResult[]} stages
 */

/**
 * @typedef {Object} WorkOperationPlan
 * @property {false|'refresh'|'import'} metadata
 * @property {false|'scan'} subtitle
 * @property {false|'maintain'|'fetch'} cover
 */

const WORK_OPERATION_PLANS = Object.freeze({
  libraryRefresh: Object.freeze({
    metadata: 'refresh',
    subtitle: 'scan',
    cover: 'maintain'
  }),
  libraryNew: Object.freeze({
    metadata: 'import',
    subtitle: 'scan',
    cover: 'fetch'
  })
});

const assertPlainObject = (value, label) => {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    throw new TypeError(`${label} 必须是对象.`);
  }
};

const assertKnownKeys = (value, allowedKeys, label) => {
  for (const key of Object.keys(value)) {
    if (!allowedKeys.includes(key)) {
      throw new TypeError(
        `${label} 包含未知字段 ${key}，允许字段: ${allowedKeys.join(', ')}.`
      );
    }
  }
};

const parseWorkOperationPlan = (input) => {
  const plan = input === undefined || input === null ? {} : input;
  assertPlainObject(plan, 'WorkOperationPlan');
  assertKnownKeys(
    plan,
    ['metadata', 'subtitle', 'cover'],
    'WorkOperationPlan'
  );

  const result = {
    metadata: plan.metadata || false,
    subtitle: plan.subtitle || false,
    cover: plan.cover || false
  };
  if (![false, 'refresh', 'import'].includes(result.metadata)) {
    throw new TypeError(
      `WorkOperationPlan.metadata 不支持模式 ${result.metadata}.`
    );
  }
  if (![false, 'scan'].includes(result.subtitle)) {
    throw new TypeError(
      `WorkOperationPlan.subtitle 不支持模式 ${result.subtitle}.`
    );
  }
  if (![false, 'maintain', 'fetch'].includes(result.cover)) {
    throw new TypeError(
      `WorkOperationPlan.cover 不支持模式 ${result.cover}.`
    );
  }

  return Object.freeze(result);
};

const classifyOperationOutcome = (status) => {
  if (['updated', 'added', 'delisted', 'repaired', 'upgraded'].includes(status)) {
    return 'succeeded';
  }
  if (status === 'skipped') return 'skipped';
  if (status === 'blocked') return 'pending';
  if (status === 'failed') return 'failed';
  throw new TypeError(`未知的操作结果: ${status}.`);
};

const assertCount = (value, label) => {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${label} 必须是非负整数.`);
  }
  return value;
};

const readResult = (input, allowedKeys, label) => {
  assertPlainObject(input, label);
  assertKnownKeys(input, allowedKeys, label);
  return input;
};

const STAGE_RESULT_KEYS = [
  'stage',
  'succeeded',
  'skipped',
  'failed',
  'pending'
];

const readScanStageResult = (input, label) => {
  const result = readResult(input, STAGE_RESULT_KEYS, label);
  if (typeof result.stage !== 'string' || result.stage.trim() === '') {
    throw new TypeError(`${label}.stage 必须是非空字符串.`);
  }

  return Object.freeze({
    stage: result.stage,
    succeeded: assertCount(result.succeeded, `${label}.succeeded`),
    skipped: assertCount(result.skipped, `${label}.skipped`),
    failed: assertCount(result.failed, `${label}.failed`),
    pending: assertCount(result.pending, `${label}.pending`)
  });
};

const createScanStageResult = (stage, input) => (
  readScanStageResult(
    { ...input, stage },
    `ScanStageResult(${stage})`
  )
);

const createScanTaskSummary = (stages) => {
  if (!Array.isArray(stages)) {
    throw new TypeError('ScanTaskSummary.stages 必须是数组.');
  }

  const seen = new Set();
  const normalized = stages.map((stage, index) => {
    const result = readScanStageResult(
      stage,
      `ScanTaskSummary.stages[${index}]`
    );
    if (seen.has(result.stage)) {
      throw new TypeError(`ScanTaskSummary 包含重复阶段 ${result.stage}.`);
    }
    seen.add(result.stage);
    return result;
  });

  return Object.freeze({
    stages: Object.freeze(normalized)
  });
};

const assertScanTaskSummary = (kind, input) => {
  const expectedStages = SCAN_TASK_STAGES[kind];
  if (!expectedStages) {
    throw new TypeError(`未知扫描类型: ${kind}`);
  }

  const summary = readResult(input, ['stages'], 'ScanTaskSummary');
  if (!Array.isArray(summary.stages)) {
    throw new TypeError('ScanTaskSummary.stages 必须是数组.');
  }
  if (summary.stages.length !== expectedStages.length) {
    throw new TypeError(
      `${kind} 扫描必须返回 ${expectedStages.length} 个阶段结果.`
    );
  }

  return Object.freeze({
    stages: Object.freeze(expectedStages.map((stage, index) => {
      const result = readScanStageResult(
        summary.stages[index],
        `ScanTaskSummary.stages[${index}]`
      );
      if (result.stage !== stage) {
        throw new TypeError(
          `${kind} 扫描第 ${index + 1} 个阶段必须是 ${stage}.`
        );
      }
      return result;
    }))
  });
};

module.exports = {
  WORK_OPERATION_PLANS,
  assertScanTaskSummary,
  classifyOperationOutcome,
  createScanStageResult,
  createScanTaskSummary,
  parseWorkOperationPlan
};
