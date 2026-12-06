// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const {
  createLibraryRefresh
} = require('../filesystem/scanner/libraryRefresh');
const {
  WORK_OPERATION_PLANS
} = require('../filesystem/scanner/contracts');

const immediateLimiter = {
  call: (operation, ...args) => operation(...args)
};

const createOutput = () => {
  const results = [];
  const mainLogs = [];
  return {
    results,
    mainLogs,
    main: (message, options) => mainLogs.push([message, options]),
    recordResult: (...args) => results.push(args),
    forWork: () => ({ error: () => {} })
  };
};

describe('library refresh orchestration', function () {
  it('runs the same work plan and aggregates operation outcomes', async function () {
    const works = [{ id: 100001 }, { id: 100002 }];
    const calls = [];
    const output = createOutput();
    const refresh = createLibraryRefresh({
      getDueWorks: async () => works,
      processWork: async (work, plan, context) => {
        calls.push({ work, plan, context });
        if (work.id === 100001) {
          return {
            workId: work.id,
            outcomes: {
              metadata: 'updated',
              subtitle: 'skipped',
              cover: 'repaired'
            }
          };
        }
        return {
          workId: work.id,
          outcomes: {
            metadata: 'failed',
            subtitle: 'updated',
            cover: 'failed'
          }
        };
      },
      createLimiter: () => immediateLimiter,
      prepareCovers: async () => {},
      output,
      assertWorker: () => {}
    });

    const result = await refresh();

    expect(calls.map(call => call.work)).to.deep.equal(works);
    expect(calls.every(call => (
      call.plan === WORK_OPERATION_PLANS.libraryRefresh
    ))).to.equal(true);
    expect(calls[0].context).to.equal(calls[1].context);
    expect(output.results.map(result => result[3])).to.deep.equal([
      '元数据：更新成功',
      '封面：修复成功',
      '元数据：处理失败',
      '字幕：更新成功',
      '封面：处理失败'
    ]);
    expect(output.mainLogs).to.deep.equal([
      ['刷新作品信息', { type: 'section' }],
      ['本次选择 2 个作品进行刷新', { type: 'entry' }],
      ['刷新作品', { type: 'section' }]
    ]);
    expect(result).to.deep.equal({
      stages: [{
        stage: 'metadata',
        succeeded: 1,
        skipped: 0,
        failed: 1,
        pending: 0
      }, {
        stage: 'subtitle',
        succeeded: 1,
        skipped: 1,
        failed: 0,
        pending: 0
      }, {
        stage: 'cover',
        succeeded: 1,
        skipped: 0,
        failed: 1,
        pending: 0
      }]
    });
  });

  it('returns zero counts when no work is selected', async function () {
    const output = createOutput();
    const refresh = createLibraryRefresh({
      getDueWorks: async () => [],
      createLimiter: () => immediateLimiter,
      prepareCovers: async () => {},
      output,
      assertWorker: () => {}
    });

    const result = await refresh();

    expect(result.stages[0]).to.deep.equal({
      stage: 'metadata',
      succeeded: 0,
      skipped: 0,
      failed: 0,
      pending: 0
    });
    expect(output.mainLogs).to.deep.equal([
      ['刷新作品信息', { type: 'section' }],
      ['没有需要刷新的作品', { type: 'entry' }]
    ]);
  });

  it('reports blocked metadata as pending for every affected work', async function () {
    const output = createOutput();
    const refresh = createLibraryRefresh({
      getDueWorks: async () => [{ id: 100001 }, { id: 100002 }],
      processWork: async work => ({
        workId: work.id,
        outcomes: {
          metadata: 'blocked',
          subtitle: 'skipped',
          cover: 'skipped'
        }
      }),
      createLimiter: () => immediateLimiter,
      prepareCovers: async () => {},
      output,
      assertWorker: () => {}
    });

    const result = await refresh();

    expect(result.stages[0].pending).to.equal(2);
    expect(result.stages[1].skipped).to.equal(2);
    expect(result.stages[2].skipped).to.equal(2);
  });
});
