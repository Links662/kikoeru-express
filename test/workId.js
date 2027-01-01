// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;

const { formatRJLabel } = require('../utils/workId');

describe('work id formatting', function () {
  it('pads RJ numbers to six or eight digits at the million boundary', function () {
    expect(formatRJLabel('083523')).to.equal('RJ083523');
    expect(formatRJLabel(999999)).to.equal('RJ999999');
    expect(formatRJLabel(1000000)).to.equal('RJ01000000');
  });

  it('rejects empty or non-numeric ids', function () {
    expect(() => formatRJLabel('')).to.throw(TypeError);
    expect(() => formatRJLabel('RJ01731224')).to.throw(TypeError);
    expect(() => formatRJLabel(null)).to.throw(TypeError);
  });
});
