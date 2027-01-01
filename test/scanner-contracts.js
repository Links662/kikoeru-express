// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const {
  WORK_OPERATION_PLANS,
  assertScanTaskSummary,
  classifyOperationOutcome,
  createScanStageResult,
  createScanTaskSummary,
  parseWorkOperationPlan
} = require('../filesystem/scanner/contracts');

describe('scanner contracts', function () {
  it('allows the supported plans but rejects unknown operations and modes', function () {
    for (const plan of [WORK_OPERATION_PLANS.libraryRefresh, WORK_OPERATION_PLANS.libraryNew]) {
      expect(parseWorkOperationPlan(plan)).to.deep.equal(plan);
    }
    expect(() => parseWorkOperationPlan({ subtitle: 'extract' })).to.throw(TypeError, '不支持模式');
    expect(() => parseWorkOperationPlan({ metadata: 'refresh', unexpected: true })).to.throw(TypeError, '未知字段');
  });

  it('classifies operation outcomes', function () {
    expect(classifyOperationOutcome('updated')).to.equal('succeeded');
    expect(classifyOperationOutcome('skipped')).to.equal('skipped');
    expect(classifyOperationOutcome('blocked')).to.equal('pending');
    expect(classifyOperationOutcome('failed')).to.equal('failed');
    expect(() => classifyOperationOutcome('unknown'))
      .to.throw(TypeError, '未知的操作结果');
  });

  const counts = { succeeded: 1, skipped: 0, failed: 0, pending: 0 };
  const stage = (name, values = {}) => createScanStageResult(name, { ...counts, ...values });

  it('freezes stage results and validates summaries by scan kind', function () {
    const metadata = stage('metadata', { succeeded: 2, skipped: 1 });
    expect(metadata).to.deep.equal({ stage: 'metadata', succeeded: 2, skipped: 1, failed: 0, pending: 0 });
    expect(Object.isFrozen(metadata)).to.equal(true);
    const online = createScanTaskSummary([
      metadata, stage('subtitle'), stage('cover', { succeeded: 0, skipped: 1 })
    ]);
    expect(online.stages[1].succeeded).to.equal(1);
    expect(online.stages[2].skipped).to.equal(1);
    expect(Object.isFrozen(online.stages)).to.equal(true);
    expect(assertScanTaskSummary('update', online)).to.deep.equal(online);
    expect(() => assertScanTaskSummary('scan', online)).to.throw(TypeError, '必须返回 1 个阶段结果');
    const tags = createScanTaskSummary([stage('tags'), stage('tagTranslations', { succeeded: 2, skipped: 1 })]);
    expect(assertScanTaskSummary('tags', tags)).to.deep.equal(tags);
  });

  it('rejects invalid counters and extra fields', function () {
    expect(() => stage('scan', { succeeded: -1 })).to.throw(TypeError, '必须是非负整数');
    expect(() => stage('scan', { unexpected: true })).to.throw(TypeError, '未知字段');
  });
});
