const assert = require('node:assert/strict');
const { getLocalScanWorkResult } = require('../filesystem/scanner/libraryScan');

describe('library scan counts', function () {
  it('counts a work once, ignoring skipped steps but not failures', function () {
    const work = { metadata: 'added', subtitle: 'skipped', cover: 'added' };
    assert.equal(getLocalScanWorkResult(work), 'succeeded');
    assert.equal(getLocalScanWorkResult({ metadata: 'failed' }), 'failed');
    assert.equal(getLocalScanWorkResult({ ...work, cover: 'failed' }), 'failed');
  });
});
