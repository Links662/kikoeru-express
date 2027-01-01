const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const knex = require('knex');
const { config } = require('../config');
const db = require('../database/db');
const { getTrackList, toTree } = require('../filesystem/utils');
const { registerUserSocket, unregisterUserSocket } = require('../state/userSockets');
const media = require('../routes/media');
const history = require('../routes/history');

const trackId = relativeName => `t-${Buffer.from(relativeName, 'utf8').toString('base64url')}`;

describe('stable track and history contract', function () {
  const firstName = '声優/01.MP3';
  const secondName = '声優/02.mp3';
  const first = trackId(firstName);
  const second = trackId(secondName);
  const lyrics = trackId('声優/01.LRC');
  let root;
  let database;
  let server;
  let originalConfig;
  let originalDb;

  const putFile = async (rel, text) => {
    const file = path.join(root, rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  };

  before(async function () {
    root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'kikoeru-track-history-'));
    await putFile(`work/${firstName}`, 'first song');
    await putFile(`work/${secondName}`, 'second song');
    await putFile(`duplicate/${firstName}`, 'song in one subfolder');
    await putFile('duplicate/別のフォルダ/01.MP3', 'song in another subfolder');
    originalConfig = { auth: config.auth, rootFolders: config.rootFolders };
    Object.assign(config, { auth: true, rootFolders: [{ id: 1, path: root }] });

    database = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await database.schema
      .createTable('t_work', table => {
        table.integer('id').primary();
        table.integer('root_folder_id');
        table.string('dir');
        table.boolean('nsfw');
      })
      .createTable('t_history', table => {
        table.integer('work_id').notNullable();
        table.string('user_name').notNullable();
        table.string('file_index').notNullable();
        table.string('file_name');
        table.integer('play_time');
        table.integer('total_time');
        table.timestamp('updated_at').defaultTo(database.fn.now());
        table.primary(['work_id', 'user_name']);
      });
    await database('t_work').insert([
      { id: 42, root_folder_id: 1, dir: 'work', nsfw: true },
      { id: 43, root_folder_id: 1, dir: 'duplicate', nsfw: false },
      { id: 44, root_folder_id: 1, dir: 'missing', nsfw: false }
    ]);
    originalDb = {
      insertHistory: db.insertHistory,
      getHistoryByWorkId: db.getHistoryByWorkId,
      getHistoryGroupByWorkId: db.getHistoryGroupByWorkId,
      getWorkTrackLocation: db.getWorkTrackLocation
    };
    await originalDb.insertHistory('alice', 42, 0, '01.MP3', 9, 70, database);
    await originalDb.insertHistory('alice', 43, 0, '01.MP3', 9, 70, database);
    await originalDb.insertHistory('alice', 44, 0, '01.MP3', 9, 70, database);
    await originalDb.insertHistory('bob', 42, second, '02.mp3', 12, 70, database);
    db.insertHistory = (...args) => originalDb.insertHistory(...args, database);
    db.getHistoryByWorkId = (username, workId, key) => originalDb.getHistoryByWorkId(username, workId, key, database);
    db.getHistoryGroupByWorkId = (username, limit) => originalDb.getHistoryGroupByWorkId(username, limit, database);
    db.getWorkTrackLocation = (workId) => originalDb.getWorkTrackLocation(workId, database);

    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      req.user = { name: req.get('x-test-user') || 'alice' };
      next();
    });
    app.use('/media', media);
    app.use('/history', history);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
  });

  after(async function () {
    if (server) await new Promise(resolve => server.close(resolve));
    if (originalDb) Object.assign(db, originalDb);
    if (originalConfig) Object.assign(config, originalConfig);
    if (database) await database.destroy();
    if (root) {
      assert.equal(await fs.realpath(root), root);
      assert.equal(path.dirname(root), await fs.realpath(os.tmpdir()));
      assert.match(path.basename(root), /^kikoeru-track-history-/);
      await fs.rm(root, { recursive: true });
    }
  });

  const request = (suffix, user = 'alice', data) => fetch(`http://127.0.0.1:${server.address().port}${suffix}`, {
    method: data ? 'PUT' : 'GET',
    headers: { 'x-test-user': user, 'content-type': 'application/json' },
    body: data ? JSON.stringify(data) : undefined
  });
  const resume = (work, selector, user) => request(`/history/by-track?work_id=${work}&${selector}`, user);
  const jsonResponse = async (response, status = 200) => {
    assert.equal(response.status, status);
    return response.json();
  };

  it('keeps the same path token after adding an attachment and emits stable media and lyric URLs', async function () {
    const dir = path.join(root, 'work');
    const before = await getTrackList(42, dir);
    assert.deepEqual(before.map(track => track.hash), [`42/${first}`, `42/${second}`]);
    await putFile('work/声優/00.JPG', 'cover');
    await putFile('work/声優/01.LRC', '[00:00.000]line');
    await putFile('work/別のフォルダ/02.LRC', '[00:00.000]unrelated');
    const after = await getTrackList(42, dir);
    assert.notEqual(after[0].hash, before[0].hash);
    const audioHashes = after.filter(track => track.ext.toLowerCase() === '.mp3').map(track => track.hash);
    assert.deepEqual(audioHashes, before.map(track => track.hash));
    const folder = toTree(after).find(entry => entry.title === '声優');
    const audio = folder.children.find(track => track.hash === `42/${first}`);
    assert.equal(audio.type, 'audio');
    assert.equal(folder.children.find(track => track.title === '00.JPG').type, 'image');
    assert.equal(folder.children.find(track => track.title === '01.LRC').type, 'text');
    const stream = await request(audio.media_stream_url.replace(/^\/api/, ''));
    assert.equal(stream.status, 200);
    assert.equal(await stream.text(), 'first song');
    assert.equal(Object.hasOwn(audio, 'mediaStreamUrl'), false);
    assert.equal(Object.hasOwn(audio, 'mediaDownloadUrl'), false);
    const download = await request(audio.media_download_url.replace(/^\/api/, ''));
    assert.equal(download.status, 200);
    assert.match(download.headers.get('content-disposition'), /01\.MP3/);
    assert.equal(await download.text(), 'first song');
    const lyric = await jsonResponse(await request(`/media/check-lrc/42/${first}`));
    assert.equal(lyric.hash, `42/${lyrics}`);
    const lyricStream = await request(`/media/stream/${lyric.hash}`);
    assert.equal(lyricStream.status, 200);
    assert.match(lyricStream.headers.get('content-type'), /^text\/plain; charset=/i);
    assert.equal(await lyricStream.text(), '[00:00.000]line');
    assert.equal((await jsonResponse(await request(`/media/check-lrc/42/${second}`))).result, false);
    const legacyIndex = after.findIndex(track => track.trackId === first);
    assert.equal((await jsonResponse(await request(`/media/check-lrc/42/${legacyIndex}`))).hash, `42/${lyrics}`);
    assert.equal((await request(`/media/stream/42/${trackId('not-in-library.mp3')}`)).status, 404);
  });

  it('uses the stored last stable key exactly and keeps reading numeric history', async function () {
    const oldPath = await request(`/history/getByWorkIdIndex?work_id=42&track_id=${second}`, 'bob');
    assert.equal(oldPath.status, 404);
    await oldPath.text();
    const stable = await jsonResponse(await resume(42, `track_id=${second}`, 'bob'));
    assert.equal(stable.track_id, second);
    assert.equal(stable.file_index, null);
    assert.equal(stable.play_time, 12);
    assert.equal(await (await resume(42, `track_id=${first}`, 'bob')).text(), '');
    assert.equal(await (await resume(42, 'file_index=0', 'bob')).text(), '');
    const legacy = await jsonResponse(await resume(42, 'file_index=0'));
    assert.equal(legacy.track_id, null);
    assert.equal(legacy.file_index, 0);
    assert.equal(legacy.play_time, 9);
  });

  it('matches legacy history by a unique audio filename, never by the old position', async function () {
    const legacy = await jsonResponse(await resume(42, `track_id=${first}`));
    assert.equal(legacy.file_index, 0); // the old slot now contains the cover
    assert.equal(legacy.track_id, null);
    assert.equal(legacy.file_name, '01.MP3');
    for (const [work, id] of [[42, second], [42, lyrics], [43, first], [44, first]]) {
      const response = await resume(work, `track_id=${id}`);
      assert.equal(response.status, 200);
      assert.equal(await response.text(), '');
    }
  });

  it('writes both selector formats, broadcasts the matching normalized row and lists it in recent', async function () {
    const events = [];
    const listener = { emit: (name, data) => events.push({ name, data }) };
    registerUserSocket('carol', listener);
    try {
      const record = { work_id: 42, file_name: '01.MP3', play_time: 23, total_time: 80 };
      for (const selector of [{ track_id: first }, { file_index: 2 }]) {
        await jsonResponse(await request('/history', 'carol', { ...record, ...selector }));
        const isStable = Boolean(selector.track_id);
        const expected = {
          track_id: isStable ? first : null,
          file_index: isStable ? null : 2,
          work_id: 42,
          play_time: 23
        };
        assert.equal(events.length, 1);
        const event = events.pop();
        assert.equal(event.name, 'HISTORY_UPDATED');
        assert.deepEqual(event.data.history, { ...event.data.history, ...expected });
        const [row] = await jsonResponse(await request('/history/recent', 'carol'));
        assert.deepEqual(row, event.data.history);
        const stored = await originalDb.getHistoryByWorkId('carol', 42, undefined, database);
        assert.equal(stored.file_index, isStable ? first : '2');
      }
    } finally {
      unregisterUserSocket('carol', listener);
    }
  });
});
