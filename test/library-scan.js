// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const {
  getLocalScanWorkResult
} = require('../filesystem/scanner/libraryScan');

describe('library scan counts', function () {
  it('counts one successful new work once across all operations', function () {
    expect(getLocalScanWorkResult({
      metadata: 'added',
      subtitle: 'skipped',
      cover: 'added'
    })).to.equal('succeeded');
  });

  it('counts a new work as failed when metadata import fails', function () {
    expect(getLocalScanWorkResult({
      metadata: 'failed'
    })).to.equal('failed');
  });

  it('counts a new work as failed when any later step fails', function () {
    expect(getLocalScanWorkResult({
      metadata: 'added',
      subtitle: 'skipped',
      cover: 'failed'
    })).to.equal('failed');
  });

  it('treats skipped steps as non-failing and counts the work once', function () {
    expect(getLocalScanWorkResult({
      metadata: 'added',
      subtitle: 'skipped',
      cover: 'added'
    })).to.equal('succeeded');
  });
});
