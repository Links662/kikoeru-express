// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { Readable, PassThrough } = require('stream');
const express = require('express');
const Jimp = require('jimp');

const axios = require('../scraper/axios');
const coverRouter = require('../routes/metadata');
const { config } = require('../config');
const {
  saveCoverImageToDisk,
  deleteCoverImageFromDisk,
  removeTemporaryCoverFiles,
  isUsableCoverFile,
  coverFilePath,
} = require('../filesystem/utils');

const NO_IMAGE_PATH = path.join(__dirname, '../static/no-image.jpg');
const JPEG = fs.readFileSync(NO_IMAGE_PATH);
const WORK_ID = 300650;
const RJCODE = String(WORK_ID);
const originalCoverFolderDir = config.coverFolderDir;
// 三种封面用颜色/尺寸都不同的真 JPEG，断言降级顺序时才能分辨到底返回了哪一张
const makeJpeg = (color, width, height) => new Jimp(width, height, color).getBufferAsync(Jimp.MIME_JPEG);
const cover = type => coverFilePath(RJCODE, type);

describe('covers', function () {
  let tempDir;
  let server;
  let main;

  before(async function () {
    main = await makeJpeg(0xff0000ff, 560, 420);
    const app = express();
    app.use('/api', coverRouter);
    app.get('/truncated', (req, res) => {
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': JPEG.length + 1000 });
      res.write(JPEG);
      setTimeout(() => res.socket?.destroy(), 20);
    });
    server = app.listen(0, '127.0.0.1');
    await require('node:events').once(server, 'listening');
  });

  after(function (done) { server.close(done); });

  beforeEach(function () {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kikoeru-covers-'));
    config.coverFolderDir = tempDir;
  });

  afterEach(function () {
    config.coverFolderDir = originalCoverFolderDir;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('only accepts files with a JPEG header', function () {
    const file = cover('main');
    expect(isUsableCoverFile(file)).to.equal(false);
    for (const [data, valid] of [['', false], ['<html>403 Forbidden</html>', false], [JPEG, true]]) {
      fs.writeFileSync(file, data);
      expect(isUsableCoverFile(file)).to.equal(valid);
    }
  });

  it('commits a valid download and preserves it on an invalid replacement', async function () {
    await saveCoverImageToDisk(Readable.from([JPEG]), RJCODE, 'sam');
    expect(fs.readdirSync(tempDir)).to.deep.equal([path.basename(cover('sam'))]);
    await assert.rejects(saveCoverImageToDisk(Readable.from([Buffer.from('<html>403</html>')]), RJCODE, 'sam'), /下载到的内容不是有效图片/);
    expect(fs.readFileSync(cover('sam'))).to.deep.equal(JPEG);
    expect(fs.readdirSync(tempDir)).to.deep.equal([path.basename(cover('sam'))]);
  });

  it('rejects a truncated HTTP response and removes the partial file', async function () {
    const response = await axios.get(`http://127.0.0.1:${server.address().port}/truncated`, { responseType: 'stream' });
    await assert.rejects(saveCoverImageToDisk(response.data, RJCODE, 'main'));
    expect(fs.readdirSync(tempDir)).to.deep.equal([]);
  });

  it('propagates source stream errors', async function () {
    const source = new PassThrough();
    const saving = saveCoverImageToDisk(source, RJCODE, 'main');
    source.write(JPEG);
    source.destroy(new Error('socket hang up'));
    await assert.rejects(saving, /socket hang up/);
    expect(fs.readdirSync(tempDir)).to.deep.equal([]);
  });

  it('cleans partial files separately from finished covers, tolerating missing types', async function () {
    fs.writeFileSync(cover('main'), JPEG);
    fs.writeFileSync(cover('240x240') + '.part', 'partial');
    await removeTemporaryCoverFiles();
    expect(fs.readdirSync(tempDir)).to.deep.equal([path.basename(cover('main'))]);
    fs.writeFileSync(cover('240x240'), JPEG);
    await deleteCoverImageFromDisk(RJCODE);
    expect(fs.readdirSync(tempDir)).to.deep.equal([]);
  });

  const expectCover = async (type, expected) => {
    const url = `http://127.0.0.1:${server.address().port}/api/cover/${WORK_ID}?type=${encodeURIComponent(type)}`;
    const response = await fetch(url);
    expect(response.status, type).to.equal(200);
    expect(Buffer.from(await response.arrayBuffer()), type).to.deep.equal(expected);
  };

  it('serves requested covers and maps legacy types', async function () {
    const sam = await makeJpeg(0x0000ffff, 100, 75);
    fs.writeFileSync(cover('main'), main);
    fs.writeFileSync(cover('sam'), sam);
    await expectCover('main', main);
    await expectCover('sam', sam);
    await expectCover('sam@2x', sam);
    await expectCover('../../evil', main);
  });

  it('falls back from sam to a usable thumbnail, main, then the placeholder', async function () {
    const thumb = await makeJpeg(0x00ff00ff, 240, 180);
    fs.writeFileSync(cover('main'), main);
    fs.writeFileSync(cover('240x240'), thumb);
    await expectCover('sam', thumb);
    fs.writeFileSync(cover('240x240'), '');
    await expectCover('240x240', main);
    fs.unlinkSync(cover('240x240'));
    await expectCover('sam', main);
    await expectCover('240x240', main);
    fs.unlinkSync(cover('main'));
    await expectCover('240x240', JPEG);
  });
});
