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
const {
  createScanStageResult,
  createScanTaskSummary
} = require('../filesystem/scanner/contracts');
const { config } = require('../config');

describe('scan log files', function () {
  let tempDir;
  let originalLogFolderDir;
  let originalLogUseDefaultPath;

  beforeEach(function () {
    originalLogFolderDir = config.logFolderDir;
    originalLogUseDefaultPath = config.logUseDefaultPath;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kikoeru-scan-logs-'));
    config.logFolderDir = tempDir;
    config.logUseDefaultPath = false;
  });

  afterEach(function () {
    config.logFolderDir = originalLogFolderDir;
    config.logUseDefaultPath = originalLogUseDefaultPath;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('creates a sortable filename from the log date', function () {
    const filename = createScanLogFilename({
      date: new Date(2026, 11, 1, 13, 25, 9)
    });

    expect(filename).to.equal('20261201.log');
  });

  it('writes main logs and work logs to one text file', async function () {
    const scanDir = tempDir;
    const filename = '20261201.log';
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
    reporter.finish(createScanTaskSummary([
      createScanStageResult('scan', {
        succeeded: 1,
        skipped: 0,
        failed: 0,
        pending: 0
      })
    ]));
    await reporter.close();

    const content = await readScanLog(filename);
    expect(content).to.include('[INFO] 收集音声文件夹');
    expect(content).to.include('[WARN] [RJ01731224] 存在多个文件夹');
    const lines = content.trim().split(/\r?\n/);
    expect(lines.at(-2)).to.include('[INFO] 执行结果');
    expect(lines.at(-1)).to.include('[SUCCESS] 本地扫描: 新增 1');

    const logs = await listScanLogs();
    expect(logs).to.have.length(1);
    expect(logs[0]).to.include({
      filename,
      date: '2026-12-01'
    });
  });

  it('appends multiple operations from the same day to one file', async function () {
    const firstFilename = createScanLogFilename({
      date: new Date(2026, 11, 1, 8, 0, 0)
    });
    const secondFilename = createScanLogFilename({
      date: new Date(2026, 11, 1, 17, 30, 0)
    });
    expect(firstFilename).to.equal(secondFilename);

    const filePath = path.join(tempDir, firstFilename);
    const firstWriter = createScanLogWriter(filePath);
    firstWriter.write('first operation\n');
    await firstWriter.close();

    const secondWriter = createScanLogWriter(filePath);
    secondWriter.write('second operation\n');
    await secondWriter.close();

    const content = await readScanLog(firstFilename);
    expect(content).to.equal('first operation\nsecond operation\n');
    expect(await listScanLogs()).to.have.length(1);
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
