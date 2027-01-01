// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;

const {
  nsfwFromAgeRating,
  nsfwFromSfwFlag
} = require('../scraper/utils');

describe('scraper nsfw defaults', function () {
  it('defaults blank DLsite ratings to R18 and recognizes explicit ratings', function () {
    for (const rating of [undefined, '', '   ', 'R18', ' r18 ']) {
      expect(nsfwFromAgeRating(rating), String(rating)).to.equal(true);
    }
    expect(nsfwFromAgeRating('全年龄')).to.equal(false);
    expect(nsfwFromAgeRating('全年齢')).to.equal(false);
  });

  it('requires an explicit HVDB SFW flag for all-ages works', function () {
    for (const flag of [undefined, '', 'false', 'unexpected']) {
      expect(nsfwFromSfwFlag(flag), String(flag)).to.equal(true);
    }
    expect(nsfwFromSfwFlag('true')).to.equal(false);
    expect(nsfwFromSfwFlag(' TRUE ')).to.equal(false);
  });
});
