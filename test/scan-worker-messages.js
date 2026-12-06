// eslint-disable-next-line node/no-unpublished-require
const chai = require('chai');
const expect = chai.expect;
const { EventEmitter } = require('events');
const { installWorkerMessageHandler } = require('../filesystem/scanner/workerMessages');

const createReporter = () => {
  const calls = [];
  return {
    calls,
    initState: () => calls.push('init-state'),
    main: (message, options) => calls.push({ message, options }),
    close: () => calls.push('close')
  };
};

describe('scan worker messages', function () {
  it('installs lifecycle handling only inside a scan worker', async function () {
    const idleProcess = new EventEmitter();
    idleProcess.env = {};
    const reporter = createReporter();

    expect(installWorkerMessageHandler({
      workerProcess: idleProcess,
      reporter,
      exit: () => {}
    })).to.equal(null);

    const workerProcess = new EventEmitter();
    workerProcess.env = { KIKOERU_SCAN_WORKER: '1' };
    const exitCodes = [];
    installWorkerMessageHandler({
      workerProcess,
      reporter,
      exit: code => exitCodes.push(code)
    });

    workerProcess.emit('message', { emit: 'SCAN_INIT_STATE' });
    workerProcess.emit('message', { exit: 1 });
    await new Promise(resolve => setImmediate(resolve));

    expect(reporter.calls).to.deep.equal([
      'init-state',
      {
        message: '执行结果',
        options: { type: 'section' }
      },
      {
        message: '终止扫描进程.',
        options: { level: 'error', type: 'summary' }
      },
      'close'
    ]);
    expect(exitCodes).to.deep.equal([1]);
  });
});
