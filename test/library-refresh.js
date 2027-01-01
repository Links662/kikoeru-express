// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const {
  createLibraryRefresh
} = require('../filesystem/scanner/libraryRefresh');
const {
  WORK_OPERATION_PLANS
} = require('../filesystem/scanner/contracts');

const refreshBatch = async outcomes => {
  const works = outcomes.map((_, index) => ({ id: index + 1 }));
  const calls = [];
  const results = [];
  const mainLogs = [];
  const refresh = createLibraryRefresh({
    getDueWorks: async () => works,
    processWork: async (work, plan, context) => {
      calls.push({ work, plan, context });
      return { workId: work.id, outcomes: outcomes[work.id - 1] };
    },
    createLimiter: () => ({ call: (operation, ...args) => operation(...args) }),
    prepareCovers: async () => {},
    assertWorker: () => {},
    output: {
      main: (message, options) => mainLogs.push([message, options]),
      recordResult: (id, result, count, message) => results.push(message),
      forWork: () => ({ error: () => {} })
    }
  });
  const { stages } = await refresh();
  expect(calls.map(call => call.work)).to.deep.equal(works);
  for (const call of calls) {
    expect(call.plan).to.equal(WORK_OPERATION_PLANS.libraryRefresh);
    expect(call.context).to.equal(calls[0].context);
  }
  return { stages, results, mainLogs };
};

describe('library refresh orchestration', function () {
  it('runs the same work plan and aggregates operation outcomes', async function () {
    const { stages, results, mainLogs } = await refreshBatch([
      { metadata: 'updated', subtitle: 'skipped', cover: 'repaired' },
      { metadata: 'failed', subtitle: 'updated', cover: 'failed' }
    ]);
    expect(results).to.deep.equal([
      '元数据：更新成功',
      '封面：修复成功',
      '元数据：处理失败',
      '字幕：更新成功',
      '封面：处理失败'
    ]);
    expect(mainLogs).to.deep.equal([
      ['刷新作品信息', { type: 'section' }],
      ['本次选择 2 个作品进行刷新', { type: 'entry' }],
      ['刷新作品', { type: 'section' }]
    ]);
    expect(stages).to.deep.equal([
      { stage: 'metadata', succeeded: 1, skipped: 0, failed: 1, pending: 0 },
      { stage: 'subtitle', succeeded: 1, skipped: 1, failed: 0, pending: 0 },
      { stage: 'cover', succeeded: 1, skipped: 0, failed: 1, pending: 0 }
    ]);
  });

  it('returns zero counts when no work is selected', async function () {
    const { stages, mainLogs } = await refreshBatch([]);
    expect(stages[0]).to.deep.equal({ stage: 'metadata', succeeded: 0, skipped: 0, failed: 0, pending: 0 });
    expect(mainLogs).to.deep.equal([
      ['刷新作品信息', { type: 'section' }],
      ['没有需要刷新的作品', { type: 'entry' }]
    ]);
  });

  it('reports blocked metadata as pending for every affected work', async function () {
    const blocked = { metadata: 'blocked', subtitle: 'skipped', cover: 'skipped' };
    const { stages } = await refreshBatch([blocked, blocked]);
    expect(stages[0].pending).to.equal(2);
    expect(stages[1].skipped).to.equal(2);
    expect(stages[2].skipped).to.equal(2);
  });
});
