const assert = require('node:assert/strict');
const { registerUserSocket, unregisterUserSocket, emitToUser } = require('../state/userSockets');

describe('user socket delivery', function () {
  it('delivers only to connected sockets of the intended user', function () {
    const delivered = [];
    const sockets = [['alice', true], ['alice', false], ['bob', true]].map(([name, connected]) => {
      const socket = { connected, emit: (event, payload) => delivered.push({ name, connected, event, payload }) };
      registerUserSocket(name, socket);
      return { name, socket };
    });
    try {
      assert.equal(emitToUser('alice', 'HISTORY_UPDATED', { workId: 1 }), 1);
      assert.equal(emitToUser('unknown', 'HISTORY_UPDATED', {}), 0);
      assert.deepEqual(delivered, [{ name: 'alice', connected: true, event: 'HISTORY_UPDATED', payload: { workId: 1 } }]);
    } finally {
      for (const { name, socket } of sockets) unregisterUserSocket(name, socket);
    }
  });
});
