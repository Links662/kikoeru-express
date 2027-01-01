// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;

const { hasLrc } = require('../filesystem/utils');

describe('subtitle detection', function () {
  it('recognizes only LRC files, regardless of case', function () {
    const tracks = [{ ext: '.mp3' }, { ext: '.srt' }, { ext: '.ass' }];
    expect(hasLrc(tracks)).to.equal(false);
    expect(hasLrc([...tracks, { ext: '.LRC' }])).to.equal(true);
    expect(hasLrc([{ ext: '.lrc' }])).to.equal(true);
  });

  it('returns false when the track list is empty or invalid', function () {
    expect(hasLrc([])).to.equal(false);
    expect(hasLrc(null)).to.equal(false);
  });
});
