// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const Jimp = require('jimp');

const scraperAxios = require('../scraper/axios');
const { config } = require('../config');
const {
  coverFilePath,
  isUsableCoverFile,
  readCoverOrigin,
  markCoverAsGenerated,
  COVER_TYPES
} = require('../filesystem/utils');
const {
  generateCoverFromMain,
  planCoverMaintenance,
  maintainCovers
} = require('../filesystem/scanner/coverMaintenance');

const WORK_ID = 300650;
const RJCODE = '300650';
const DAY = 24 * 60 * 60 * 1000;
const originalCoverFolderDir = config.coverFolderDir;
const originalUpgradeTypes = config.coverUpgradeTypes;
const originalUpgradeInterval = config.coverUpgradeIntervalDays;
const originalRetryGet = scraperAxios.retryGet;

const makeJpeg = (color, width, height) => new Jimp(width, height, color).getBufferAsync(Jimp.MIME_JPEG);

// 打桩 DLsite 图片下载：download 为 null 时模拟失败
const stubDownload = (buffer) => {
  scraperAxios.retryGet = async () => {
    if (!buffer) throw new Error('模拟下载失败');
    return { status: 200, data: Readable.from([buffer]), config: {} };
  };
};

describe('cover maintenance', function () {
  let tempDir;
  let mainJpeg;
  let samJpeg;

  before(async function () {
    mainJpeg = await makeJpeg(0xff0000ff, 560, 420);
    samJpeg = await makeJpeg(0x0000ffff, 100, 100);
  });

  beforeEach(function () {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kikoeru-covers-'));
    config.coverFolderDir = tempDir;
    config.coverUpgradeTypes = ['sam'];
    config.coverUpgradeIntervalDays = 7;
  });

  afterEach(function () {
    config.coverFolderDir = originalCoverFolderDir;
    config.coverUpgradeTypes = originalUpgradeTypes;
    config.coverUpgradeIntervalDays = originalUpgradeInterval;
    scraperAxios.retryGet = originalRetryGet;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const writeCovers = (types = COVER_TYPES) => {
    for (const type of types) {
      fs.writeFileSync(coverFilePath(RJCODE, type), type === 'main' ? mainJpeg : samJpeg);
    }
  };

  it('updates one origin marker without altering JPEG data', async function () {
    writeCovers(['main']);
    const file = coverFilePath(RJCODE, 'main');
    const meta = { from: 'main', mainSize: 123, mainMtime: 456, at: 789, tried: null };
    await markCoverAsGenerated(file, meta);
    await markCoverAsGenerated(file, { ...meta, tried: 99 });
    const marked = fs.readFileSync(file);
    const marker = Buffer.from('kikoeru-origin:');
    expect(marked.indexOf(marker)).to.be.greaterThan(0);
    expect(marked.lastIndexOf(marker)).to.equal(marked.indexOf(marker));
    expect(marked.subarray(2 - mainJpeg.length)).to.deep.equal(mainJpeg.subarray(2));
    expect(readCoverOrigin(file)).to.deep.equal({ ...meta, tried: 99 });
    const image = await Jimp.read(file);
    expect(image.bitmap).to.include({ width: 560, height: 420 });
  });

  it('skips complete originals', async function () {
    writeCovers();
    expect(planCoverMaintenance(WORK_ID)).to.deep.equal({ missing: [], stale: [], upgradable: [] });
    expect(await maintainCovers(WORK_ID)).to.equal('skipped');
  });

  it('regenerates stale thumbnails locally after main changes', async function () {
    writeCovers();
    await generateCoverFromMain(WORK_ID, 'sam');
    fs.writeFileSync(coverFilePath(RJCODE, 'main'), await makeJpeg(0x00ff00ff, 480, 360));
    let requests = 0;
    scraperAxios.retryGet = async () => { requests++; throw new Error('unexpected download'); };
    expect(planCoverMaintenance(WORK_ID)).to.deep.include({ stale: ['sam'], upgradable: [] });
    expect(await maintainCovers(WORK_ID)).to.equal('repaired');
    expect(requests).to.equal(0);
    const image = await Jimp.read(coverFilePath(RJCODE, 'sam'));
    expect(image.bitmap).to.include({ width: 100, height: 75 });
  });

  it('keeps generated covers on failure and upgrades only after the retry interval', async function () {
    writeCovers();
    await generateCoverFromMain(WORK_ID, 'sam');
    const file = coverFilePath(RJCODE, 'sam');
    expect(planCoverMaintenance(WORK_ID).upgradable).to.deep.equal(['sam']);
    stubDownload(null);
    expect(await maintainCovers(WORK_ID)).to.equal('skipped');
    const origin = readCoverOrigin(file);
    expect(origin.from).to.equal('main');
    expect(origin.tried).to.be.a('number');
    expect(isUsableCoverFile(file)).to.equal(true);
    expect(planCoverMaintenance(WORK_ID).upgradable).to.deep.equal([]);

    await markCoverAsGenerated(file, { ...origin, tried: Date.now() - 8 * DAY });
    stubDownload(samJpeg);
    expect(await maintainCovers(WORK_ID)).to.equal('upgraded');
    expect(fs.readFileSync(file)).to.deep.equal(samJpeg);
    expect(readCoverOrigin(file)).to.equal(null);
    expect(planCoverMaintenance(WORK_ID).upgradable).to.deep.equal([]);
  });
});
