// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;

const { isDlsiteBlockedError } = require('../scraper/dlsite');

describe('DLsite request policy', function () {
  it('treats authentication, forbidden and rate-limit responses as blocking', function () {
    for (const status of [401, 403, 429]) {
      expect(isDlsiteBlockedError({ response: { status } })).to.equal(true);
    }
    expect(isDlsiteBlockedError({ response: { status: 500 } })).to.equal(false);
  });

});
