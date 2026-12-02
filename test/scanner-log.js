// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;

const {
  createLog,
  formatConsoleLog,
  formatTextLog,
  LOG_INDENT,
  LOG_TYPES
} = require('../filesystem/scannerLog');

describe('scanner logs', function () {
  it('defines three log types with fixed indentation', function () {
    expect(LOG_TYPES).to.deep.equal({
      section: 'section',
      entry: 'entry',
      summary: 'summary'
    });
    expect(LOG_INDENT).to.deep.equal({
      section: 0,
      summary: 0,
      entry: 1
    });
  });

  it('removes the trailing sentence period and formats entry output', function () {
    const log = createLog('[RJ01731224] 存在多个文件夹.', {
      level: 'warn',
      type: 'entry',
      workId: '1731224'
    });

    expect(log.message).to.equal('[RJ01731224] 存在多个文件夹');
    expect(log.level).to.equal('warn');
    expect(log.type).to.equal('entry');
    expect(log).to.not.have.property('depth');
    expect(log.workId).to.equal(1731224);
    expect(log.id).to.be.a('number');
    expect(log.timestamp).to.be.a('number');
    expect(formatConsoleLog(log)).to.equal('  ! [RJ01731224] 存在多个文件夹');
    expect(formatTextLog(log)).to.match(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} \[WARN\] \[RJ01731224\] 存在多个文件夹$/
    );
  });

  it('falls back to entry for unknown metadata', function () {
    const log = createLog('普通日志', {
      level: 'fatal',
      type: 'unknown'
    });

    expect(log.level).to.equal('info');
    expect(log.type).to.equal('entry');
    expect(log).to.not.have.property('depth');
    expect(log).to.not.have.property('workId');
    expect(log.message).to.equal('普通日志');
  });
});
