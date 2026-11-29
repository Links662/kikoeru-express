const { libraryRefresh } = require('./scanner/libraryRefresh');
const { runScanWorker } = require('./scanner/operationRunner');

runScanWorker('update', libraryRefresh);
