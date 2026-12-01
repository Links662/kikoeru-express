const { createProgressReporter } = require('./progressReporter');
const { createScanLogWriter } = require('../../logging/scanLogFiles');

module.exports = createProgressReporter({
  logWriter: process.env.KIKOERU_SCAN_LOG_FILE
    ? createScanLogWriter(process.env.KIKOERU_SCAN_LOG_FILE, {
      onError: error => {
        console.error('扫描日志写入失败:', error);
      }
    })
    : null
});
