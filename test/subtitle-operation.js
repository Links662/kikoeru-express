// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const {
  createSubtitleOperation
} = require('../filesystem/scanner/subtitleOperation');

describe('subtitle operation', function () {
  it('updates subtitle state for one work', async function () {
    const updates = [];
    const operation = createSubtitleOperation({
      loadSubtitleWork: async id => ({
        id,
        root_folder_id: 1,
        dir: 'RJ100001',
        subtitle: false
      }),
      findRoot: () => ({ path: 'library' }),
      listTracks: async () => [{ path: 'track.lrc' }],
      detectSubtitle: () => true,
      updateSubtitle: async (id, subtitle) => {
        updates.push({ id, subtitle });
      },
      output: {
        forWork: () => ({
          console: () => {},
          error: () => {}
        })
      },
      assertWorker: () => {}
    });

    const result = await operation({ id: 100001 });

    expect(result).to.equal('updated');
    expect(updates).to.deep.equal([{ id: 100001, subtitle: true }]);
  });
});
