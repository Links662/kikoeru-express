// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const {
  createCoverOperation
} = require('../filesystem/scanner/coverOperation');

describe('cover operation', function () {
  it('dispatches maintain and fetch modes', async function () {
    const calls = [];
    const operation = createCoverOperation({
      maintain: async id => {
        calls.push({ mode: 'maintain', id });
        return 'repaired';
      },
      fetch: async id => {
        calls.push({ mode: 'fetch', id });
        return 'added';
      },
      assertWorker: () => {}
    });

    expect(await operation({ id: 100001 }, 'maintain')).to.equal('repaired');
    expect(await operation({ id: 100002 }, 'fetch')).to.equal('added');
    expect(calls).to.deep.equal([
      { mode: 'maintain', id: 100001 },
      { mode: 'fetch', id: 100002 }
    ]);
  });
});
