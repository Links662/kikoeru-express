const assert = require('node:assert/strict');
const path = require('node:path');
const { config, setBootstrapConfig } = require('../config');

describe('bootstrap log settings', function () {
  it('resolves custom log directories and restores the default root when enabled', function () {
    const { logFolderDir, logUseDefaultPath } = config;
    try {
      setBootstrapConfig({ logFolderDir: 'custom-logs', logUseDefaultPath: false }, false);
      assert.equal(config.logFolderDir, path.join(__dirname, '..', 'custom-logs'));
      setBootstrapConfig({ logUseDefaultPath: true }, false);
      assert.equal(config.logFolderDir, path.join(__dirname, '..', 'logs'));
    } finally {
      setBootstrapConfig({ logFolderDir, logUseDefaultPath }, false);
    }
  });
});
