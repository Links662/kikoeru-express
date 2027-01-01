const assert = require('node:assert/strict');
const express = require('express');
const db = require('../database/db');
const history = require('../routes/history');

describe('PUT /api/history', function () {
  const originalInsert = db.insertHistory;
  const originalGet = db.getHistoryByWorkId;
  const writes = [];
  let server;

  before(function (done) {
    db.insertHistory = async (...args) => { writes.push(args); };
    db.getHistoryByWorkId = async () => null;
    const app = express();
    app.use(express.json());
    app.use('/api/history', (req, res, next) => {
      req.user = { name: 'admin' };
      next();
    }, history);
    server = app.listen(0, '127.0.0.1', done);
  });

  after(function (done) {
    db.insertHistory = originalInsert;
    db.getHistoryByWorkId = originalGet;
    server.close(done);
  });

  beforeEach(function () { writes.length = 0; });

  const put = async (position, duration) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/history`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        work_id: 42, file_index: 0, file_name: 'track.mp3', play_time: position, total_time: duration
      })
    });
    await response.json();
    return response.status;
  };

  it('rejects invalid times before rounding or writing', async function () {
    for (const [position, duration] of [[null, 10], [0, '1e999'], [-0.1, 10], [0, 0], [1.9, 1.8]]) {
      assert.equal(await put(position, duration), 400, `position=${position}, duration=${duration}`);
    }
    assert.equal(writes.length, 0);
  });

  it('stores valid start and end positions in whole seconds', async function () {
    assert.equal(await put(0, 0.8), 200);
    assert.equal(await put('2.5', '2.5'), 200);
    assert.deepEqual(writes.map(args => args.slice(-2)), [[0, 1], [2, 2]]);
  });
});
