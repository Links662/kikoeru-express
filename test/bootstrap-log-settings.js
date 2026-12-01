// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const path = require('path');
const {
  config,
  setBootstrapConfig
} = require('../config');

describe('bootstrap log settings', function () {
  let originalLogFolderDir;
  let originalLogUseDefaultPath;

  beforeEach(function () {
    originalLogFolderDir = config.logFolderDir;
    originalLogUseDefaultPath = config.logUseDefaultPath;
  });

  afterEach(function () {
    setBootstrapConfig({
      logFolderDir: originalLogFolderDir,
      logUseDefaultPath: originalLogUseDefaultPath
    }, false);
  });

  it('resolves a custom log directory like the cover directory', function () {
    setBootstrapConfig({
      logFolderDir: 'custom-logs',
      logUseDefaultPath: false
    }, false);

    expect(config.logFolderDir).to.equal(
      path.join(__dirname, '..', 'custom-logs')
    );
  });

  it('uses the fixed log root when the default path is enabled', function () {
    setBootstrapConfig({
      logFolderDir: path.join(__dirname, '..', 'custom-logs'),
      logUseDefaultPath: true
    }, false);

    expect(config.logFolderDir).to.equal(
      path.join(__dirname, '..', 'logs')
    );
  });
});
