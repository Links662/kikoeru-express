// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;

describe('scan worker boundary', function () {
  it('rejects direct invocation of every scan operation', async function () {
    const marker = process.env.KIKOERU_SCAN_WORKER;
    delete process.env.KIKOERU_SCAN_WORKER;

    try {
      const { performScan } = require('../filesystem/scanner/libraryScan');
      const {
        runMetadataOperation
      } = require('../filesystem/scanner/metadataOperation');
      const { performTagScan } = require('../filesystem/scanner/tagSync');
      const {
        libraryRefresh
      } = require('../filesystem/scanner/libraryRefresh');
      const {
        runSubtitleOperation
      } = require('../filesystem/scanner/subtitleOperation');
      const {
        runCoverOperation
      } = require('../filesystem/scanner/coverOperation');
      const operations = [
        performScan,
        performTagScan,
        libraryRefresh,
        runMetadataOperation,
        runSubtitleOperation,
        runCoverOperation
      ];

      for (const operation of operations) {
        let error;
        try {
          await operation();
        } catch (err) {
          error = err;
        }

        expect(error).to.be.an('error');
        expect(error.message).to.include('扫描 worker 只能通过扫描子系统启动');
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
