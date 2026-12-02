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
  it('validates work operation plans', function () {
    expect(parseWorkOperationPlan(
      WORK_OPERATION_PLANS.libraryRefresh
    )).to.deep.equal(WORK_OPERATION_PLANS.libraryRefresh);
    expect(parseWorkOperationPlan(
      WORK_OPERATION_PLANS.libraryNew
    )).to.deep.equal(WORK_OPERATION_PLANS.libraryNew);
  });

  it('rejects unknown operations and modes', function () {
    expect(() => parseWorkOperationPlan({
      subtitle: 'extract'
    })).to.throw(TypeError, '不支持模式');
    expect(() => parseWorkOperationPlan({
      metadata: 'refresh',
      unexpected: true
    })).to.throw(TypeError, '未知字段');
  });

  it('classifies operation outcomes', function () {
    expect(classifyOperationOutcome('updated')).to.equal('succeeded');
    expect(classifyOperationOutcome('skipped')).to.equal('skipped');
    expect(classifyOperationOutcome('blocked')).to.equal('pending');
    expect(classifyOperationOutcome('failed')).to.equal('failed');
    expect(() => classifyOperationOutcome('unknown'))
      .to.throw(TypeError, '未知的操作结果');
  });

  it('validates and freezes one shared stage result shape', function () {
    const metadata = createScanStageResult('metadata', {
      succeeded: 2,
      skipped: 1,
      failed: 0,
      pending: 0
    });

    expect(metadata).to.deep.equal({
      stage: 'metadata',
      succeeded: 2,
      skipped: 1,
      failed: 0,
      pending: 0
    });
    expect(Object.isFrozen(metadata)).to.equal(true);

    const online = createScanTaskSummary([
      metadata,
      createScanStageResult('subtitle', {
        succeeded: 1,
        skipped: 0,
        failed: 0,
        pending: 0
      }),
      createScanStageResult('cover', {
        succeeded: 0,
        skipped: 1,
        failed: 0,
        pending: 0
      })
    ]);
    expect(online.stages[1].succeeded).to.equal(1);
    expect(online.stages[2].skipped).to.equal(1);
    expect(Object.isFrozen(online.stages)).to.equal(true);
  });

  it('rejects incomplete or malformed results', function () {
    expect(() => createScanStageResult('scan', {
      succeeded: -1,
      skipped: 0,
      failed: 0,
      pending: 0
    })).to.throw(TypeError, '必须是非负整数');
    expect(() => createScanStageResult('scan', {
      succeeded: 1,
      skipped: 0,
      failed: 0,
      pending: 0,
      unexpected: true
    })).to.throw(TypeError, '未知字段');
  });

  it('validates that a summary matches the scan kind', function () {
    const summary = createScanTaskSummary([
      createScanStageResult('metadata', {
        succeeded: 1,
        skipped: 0,
        failed: 0,
        pending: 0
      }),
      createScanStageResult('subtitle', {
        succeeded: 1,
        skipped: 0,
        failed: 0,
        pending: 0
      }),
      createScanStageResult('cover', {
        succeeded: 1,
        skipped: 0,
        failed: 0,
        pending: 0
      })
    ]);

    expect(assertScanTaskSummary('update', summary)).to.deep.equal(summary);
    expect(() => assertScanTaskSummary('scan', summary)).to.throw(
      TypeError,
      '必须返回 1 个阶段结果'
    );

    const tags = createScanTaskSummary([
      createScanStageResult('tags', {
        succeeded: 1,
        skipped: 0,
        failed: 0,
        pending: 0
      }),
      createScanStageResult('tagTranslations', {
        succeeded: 2,
        skipped: 1,
        failed: 0,
        pending: 0
      })
    ]);
    expect(assertScanTaskSummary('tags', tags)).to.deep.equal(tags);
  });
});
