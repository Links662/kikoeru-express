const assert = require('node:assert/strict');

describe('scan worker boundary', function () {
  it('rejects direct invocation of every scan operation', async function () {
    const marker = process.env.KIKOERU_SCAN_WORKER;
    delete process.env.KIKOERU_SCAN_WORKER;

    try {
      const operations = [
        require('../filesystem/scanner/libraryScan').performScan,
        require('../filesystem/scanner/tagSync').performTagScan,
        require('../filesystem/scanner/libraryRefresh').libraryRefresh,
        require('../filesystem/scanner/metadataOperation').runMetadataOperation,
        require('../filesystem/scanner/subtitleOperation').runSubtitleOperation,
        require('../filesystem/scanner/coverOperation').runCoverOperation
      ];
      for (const operation of operations) {
        await assert.rejects(operation(), /扫描 worker 只能通过扫描子系统启动/, operation.name);
      }
    } finally {
      if (marker === undefined) {
        delete process.env.KIKOERU_SCAN_WORKER;
      } else {
        process.env.KIKOERU_SCAN_WORKER = marker;
      }
    }
  });
});
