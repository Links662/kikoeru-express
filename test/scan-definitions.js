// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const fs = require('fs');
const {
  SCAN_DEFINITIONS,
  SCANNER_ENTRY,
  SCAN_KINDS,
  SCAN_TASK_STAGES
} = require('../state/scanDefinitions');

describe('scan definitions', function () {
  it('maps each unique scan kind and action to a worker', function () {
    expect(SCAN_KINDS).to.deep.equal(['scan', 'update', 'tags']);
    expect(new Set(SCAN_DEFINITIONS.map(item => item.actionEvent)).size).to.equal(SCAN_DEFINITIONS.length);
    for (const { actionEvent, kind } of SCAN_DEFINITIONS) {
      expect(actionEvent).to.match(/^PERFORM_/);
      expect(SCANNER_ENTRY[kind]).to.be.a('string');
      expect(fs.existsSync(SCANNER_ENTRY[kind]), kind).to.equal(true);
    }
  });

  it('defines the summary stages for every scan kind', function () {
    expect(SCAN_TASK_STAGES).to.deep.equal({
      scan: ['scan'],
      update: ['metadata', 'subtitle', 'cover'],
      tags: ['tags', 'tagTranslations']
    });
  });
});
