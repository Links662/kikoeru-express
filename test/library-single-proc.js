const assert = require('node:assert/strict');
const { createLibrarySingleProc } = require('../filesystem/scanner/librarySingleProc');
const { WORK_OPERATION_PLANS: plans } = require('../filesystem/scanner/contracts');

const createProcessor = (metadata, subtitle = 'updated') => {
  const calls = [];
  const errors = [];
  const operation = (name, result) => async (work, mode) => {
    calls.push([name, mode]);
    if (result instanceof Error) throw result;
    return result;
  };
  const run = createLibrarySingleProc({
    metadataOperation: operation('metadata', metadata),
    subtitleOperation: operation('subtitle', subtitle),
    coverOperation: operation('cover', 'repaired'),
    output: {
      startTask: () => {},
      finishTask: () => {},
      forWork: () => ({ error: message => errors.push(message) })
    }
  });
  return { run, calls, errors };
};

describe('library single work processor', function () {
  it('runs refresh stages in order even after reported or thrown metadata failures', async function () {
    const failure = new Error('模拟失败');
    for (const [metadata, subtitle] of [['updated', 'skipped'], ['failed', 'updated'], [failure, 'updated']]) {
      const { run, calls, errors } = createProcessor(metadata, subtitle);
      const { outcomes } = await run({ id: 100001 }, plans.libraryRefresh);
      assert.deepEqual(calls, [['metadata', 'refresh'], ['subtitle', 'scan'], ['cover', 'maintain']]);
      assert.deepEqual(outcomes, {
        metadata: metadata === failure ? 'failed' : metadata, subtitle, cover: 'repaired'
      });
      assert.deepEqual(errors, metadata instanceof Error ? ['元数据操作失败: 模拟失败'] : []);
    }
  });

  it('stops dependent operations when new work import fails', async function () {
    const { run, calls } = createProcessor('failed');
    const work = { id: 100001, rootFolderId: 1, relativePath: 'RJ100001' };
    const { outcomes } = await run(work, plans.libraryNew);
    assert.deepEqual(calls, [['metadata', 'import']]);
    assert.deepEqual(outcomes, { metadata: 'failed' });
  });

  it('skips only metadata after the shared stream is blocked', async function () {
    const { run, calls } = createProcessor('blocked');
    const context = { metadataState: { blocked: false } };
    for (const id of [100001, 100002]) {
      const { outcomes } = await run({ id }, plans.libraryRefresh, context);
      assert.deepEqual(outcomes, { metadata: 'blocked', subtitle: 'updated', cover: 'repaired' });
    }
    assert.equal(calls.filter(([name]) => name === 'metadata').length, 1);
  });
});
