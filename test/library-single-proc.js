// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const {
  createLibrarySingleProc
} = require('../filesystem/scanner/librarySingleProc');
const {
  WORK_OPERATION_PLANS
} = require('../filesystem/scanner/contracts');

const createOutput = () => ({
  startTask: () => {},
  finishTask: () => {},
  forWork: () => ({ error: () => {} })
});

describe('library single work processor', function () {
  it('executes enabled operations in order with their modes', async function () {
    const calls = [];
    const process = createLibrarySingleProc({
      metadataOperation: async (work, mode) => {
        calls.push({ name: 'metadata', work, mode });
        return 'updated';
      },
      subtitleOperation: async (work, mode) => {
        calls.push({ name: 'subtitle', work, mode });
        return 'skipped';
      },
      coverOperation: async (work, mode) => {
        calls.push({ name: 'cover', work, mode });
        return 'repaired';
      },
      output: createOutput()
    });
    const work = { id: 100001 };

    const result = await process(
      work,
      WORK_OPERATION_PLANS.libraryRefresh
    );

    expect(calls.map(call => [call.name, call.mode])).to.deep.equal([
      ['metadata', 'refresh'],
      ['subtitle', 'scan'],
      ['cover', 'maintain']
    ]);
    expect(result.outcomes).to.deep.equal({
      metadata: 'updated',
      subtitle: 'skipped',
      cover: 'repaired'
    });
  });

  it('continues after metadata refresh failure', async function () {
    const calls = [];
    const process = createLibrarySingleProc({
      metadataOperation: async () => {
        calls.push('metadata');
        return 'failed';
      },
      subtitleOperation: async () => {
        calls.push('subtitle');
        return 'updated';
      },
      coverOperation: async () => {
        calls.push('cover');
        return 'skipped';
      },
      output: createOutput()
    });

    const result = await process(
      { id: 100001 },
      WORK_OPERATION_PLANS.libraryRefresh
    );

    expect(calls).to.deep.equal(['metadata', 'subtitle', 'cover']);
    expect(result.outcomes.metadata).to.equal('failed');
    expect(result.outcomes.subtitle).to.equal('updated');
  });

  it('stops dependent operations when new work import fails', async function () {
    const calls = [];
    const process = createLibrarySingleProc({
      metadataOperation: async () => {
        calls.push('metadata');
        return 'failed';
      },
      subtitleOperation: async () => {
        calls.push('subtitle');
        return 'skipped';
      },
      coverOperation: async () => {
        calls.push('cover');
        return 'added';
      },
      output: createOutput()
    });

    const result = await process(
      { id: 100001, rootFolderId: 1, relativePath: 'RJ100001' },
      WORK_OPERATION_PLANS.libraryNew
    );

    expect(calls).to.deep.equal(['metadata']);
    expect(result.outcomes).to.deep.equal({ metadata: 'failed' });
  });

  it('skips metadata after the shared stream is blocked', async function () {
    let metadataCalls = 0;
    const process = createLibrarySingleProc({
      metadataOperation: async () => {
        metadataCalls += 1;
        return 'blocked';
      },
      subtitleOperation: async () => 'skipped',
      coverOperation: async () => 'skipped',
      output: createOutput()
    });
    const context = { metadataState: { blocked: false } };

    const first = await process(
      { id: 100001 },
      WORK_OPERATION_PLANS.libraryRefresh,
      context
    );
    const second = await process(
      { id: 100002 },
      WORK_OPERATION_PLANS.libraryRefresh,
      context
    );

    expect(metadataCalls).to.equal(1);
    expect(first.outcomes.metadata).to.equal('blocked');
    expect(second.outcomes.metadata).to.equal('blocked');
  });

  it('uses Chinese operation names in error logs', async function () {
    const messages = [];
    const process = createLibrarySingleProc({
      metadataOperation: async () => {
        throw new Error('模拟失败');
      },
      subtitleOperation: async () => 'skipped',
      coverOperation: async () => 'skipped',
      output: {
        startTask: () => {},
        finishTask: () => {},
        forWork: () => ({
          error: message => messages.push(message)
        })
      }
    });

    await process(
      { id: 100001 },
      WORK_OPERATION_PLANS.libraryRefresh
    );

    expect(messages).to.deep.equal([
      '元数据操作失败: 模拟失败'
    ]);
  });
});
