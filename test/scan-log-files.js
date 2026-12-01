// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  createScanLogFilename,
  createScanLogWriter,
  listScanLogs,
  readScanLog
} = require('../logging/scanLogFiles');
const { createProgressReporter } = require('../filesystem/scanner/progressReporter');

describe('scan log files', function () {
  let tempDir;
  let originalLogDir;

  beforeEach(function () {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kikoeru-scan-logs-'));
    originalLogDir = process.env.KIKOERU_LOG_DIR;
    process.env.KIKOERU_LOG_DIR = tempDir;
  });

  afterEach(function () {
    if (originalLogDir === undefined) {
      delete process.env.KIKOERU_LOG_DIR;
    } else {
      process.env.KIKOERU_LOG_DIR = originalLogDir;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('creates a sortable filename from the scan start time', function () {
    const filename = createScanLogFilename({
      startedAt: new Date(2026, 11, 1, 13, 25, 9),
      kind: 'scan',
      taskId: 12
    });

    expect(filename).to.equal('20261201-132509-scan-12.log');
  });

  it('writes main logs and work logs to one text file', async function () {
    const scanDir = path.join(tempDir, 'scans');
    const filename = '20261201-132509-scan-12.log';
    const filePath = path.join(scanDir, filename);
    const writer = createScanLogWriter(filePath);
    const reporter = createProgressReporter({
      send: () => {},
      output: {
        log: () => {},
        warn: () => {},
        error: () => {}
      },
      logWriter: writer
    });

    reporter.main('收集音声文件夹', { type: 'section' });
    reporter.forWork(1731224).warn('存在多个文件夹.');
    await reporter.close();

    const content = await readScanLog(filename);
    expect(content).to.include('[INFO] 收集音声文件夹');
    expect(content).to.include('[WARN] [RJ01731224] 存在多个文件夹.');

    const logs = await listScanLogs();
    expect(logs).to.have.length(1);
    expect(logs[0]).to.include({
      filename,
      kind: 'scan',
      taskId: 12
    });
  });

  it('rejects filenames that are not scan log files', async function () {
    let error;
    try {
      await readScanLog('../config.json');
    } catch (err) {
      error = err;
    }

    expect(error).to.be.an('error');
    expect(error.status).to.equal(400);
  });
});
