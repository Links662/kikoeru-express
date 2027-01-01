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

  it('rejects missing, nonnumeric and nonfinite times without writing', async function () {
    for (const invalid of [null, undefined, '', ' ', false, [], [1], {}, 'NaN', 'Infinity', '1e999', '1s']) {
      assert.equal(await put(invalid, 10), 400);
      assert.equal(await put(0, invalid), 400);
    }
    assert.equal(writes.length, 0);
  });

  it('checks bounds before truncating fractional seconds', async function () {
    for (const [position, duration] of [[-0.1, 10], [0, -1], [0, 0], [1.9, 1.8], ['10.1', '10']]) {
      assert.equal(await put(position, duration), 400);
    }
    assert.equal(writes.length, 0);
  });

  it('accepts zero, decimals, numeric strings and the end position as integer seconds', async function () {
    for (const [position, duration, expected] of [
      [0, 10, [0, 10]], [1.75, 2.9, [1, 2]], ['2.5', '2.5', [2, 2]], [1e-7, 0.8, [0, 1]]
    ]) {
      assert.equal(await put(position, duration), 200);
      assert.deepEqual(writes.pop(), ['admin', 42, 0, 'track.mp3', ...expected]);
    }
  });
});
