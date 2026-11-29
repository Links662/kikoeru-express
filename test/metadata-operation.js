// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const {
  createMetadataOperation
} = require('../filesystem/scanner/metadataOperation');

const output = {
  forWork: () => ({
    progress: () => {},
    warn: () => {},
    error: () => {}
  })
};

describe('metadata operation', function () {
  it('refreshes metadata for an existing work', async function () {
    const calls = [];
    const operation = createMetadataOperation({
      scrapeMetadata: async id => {
        calls.push({ name: 'scrape', id });
        return { id, title: 'title' };
      },
      updateWork: async (metadata, options) => {
        calls.push({ name: 'update', metadata, options });
      },
      output,
      assertWorker: () => {}
    });

    const result = await operation({ id: 100001 }, 'refresh');

    expect(result).to.equal('updated');
    expect(calls[1].metadata.id).to.equal(100001);
  });

  it('imports a new work without scanning subtitles there', async function () {
    let inserted;
    const operation = createMetadataOperation({
      scrapeMetadata: async () => ({ title: 'title' }),
      insertWork: async metadata => {
        inserted = metadata;
      },
      output,
      assertWorker: () => {}
    });

    const result = await operation({
      id: 100001,
      rootFolderId: 1,
      relativePath: 'RJ100001'
    }, 'import');

    expect(result).to.equal('added');
    expect(inserted.rootFolderId).to.equal(1);
    expect(inserted.dir).to.equal('RJ100001');
    expect(inserted).to.not.have.property('subtitle');
  });
});
