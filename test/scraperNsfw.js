// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;

const { nsfwFromSfwFlag } = require('../scraper/utils');

describe('scraper nsfw defaults', function () {
  it('requires an explicit HVDB SFW flag for all-ages works', function () {
    for (const flag of [undefined, '', 'false', 'unexpected']) {
      expect(nsfwFromSfwFlag(flag), String(flag)).to.equal(true);
    }
    expect(nsfwFromSfwFlag('true')).to.equal(false);
    expect(nsfwFromSfwFlag(' TRUE ')).to.equal(false);
  });
});
