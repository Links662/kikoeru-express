const db = require('../../database/db');
const { loadRuntimeSettings } = require('../../settings');
const { assertScanSubsystemProcess } = require('../scanWorkerGuard');
const { assertScanTaskSummary } = require('./contracts');
const reporter = require('./reporter');
const { installWorkerMessageHandler } = require('./workerMessages');

installWorkerMessageHandler();

const createScanWorkerRunner = ({
  database = db,
  loadSettings = loadRuntimeSettings,
  assertWorker = assertScanSubsystemProcess,
  finish = reporter.finish,
  exit = process.exit,
  output = console
} = {}) => async (kind, operation) => {
  let exitCode = 0;
  let databaseMayBeOpen = false;

  try {
    assertWorker();
    databaseMayBeOpen = true;
    await loadSettings();
    const summary = await operation();
    finish(assertScanTaskSummary(kind, summary));
  } catch (err) {
    output.error(err);
    exitCode = 1;
  } finally {
    if (databaseMayBeOpen) {
      try {
        await database.knex.destroy();
      } catch (err) {
        output.error(err);
        exitCode = 1;
      }
    }
  }

  exit(exitCode);
  return exitCode;
};

const runScanWorker = createScanWorkerRunner();

module.exports = {
  createScanWorkerRunner,
  runScanWorker
};
