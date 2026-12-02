const path = require('path');

const SCAN_DEFINITIONS = Object.freeze([
  {
    kind: 'scan',
    actionEvent: 'PERFORM_SCAN',
    worker: 'scanWorker.js',
    stages: Object.freeze(['scan'])
  },
  {
    kind: 'update',
    actionEvent: 'PERFORM_UPDATE',
    worker: 'updateWorker.js',
    stages: Object.freeze(['metadata', 'subtitle', 'cover'])
  },
  {
    kind: 'tags',
    actionEvent: 'PERFORM_TAG_SCAN',
    worker: 'tagScanWorker.js',
    stages: Object.freeze(['tags', 'tagTranslations'])
  }
]);

const SCANNER_ENTRY = Object.freeze(Object.fromEntries(
  SCAN_DEFINITIONS.map(definition => [
    definition.kind,
    path.join(__dirname, '../filesystem', definition.worker)
  ])
));

const SCAN_KINDS = Object.freeze(
  SCAN_DEFINITIONS.map(definition => definition.kind)
);

const SCAN_TASK_STAGES = Object.freeze(Object.fromEntries(
  SCAN_DEFINITIONS.map(definition => [
    definition.kind,
    definition.stages
  ])
));

module.exports = {
  SCAN_DEFINITIONS,
  SCANNER_ENTRY,
  SCAN_KINDS,
  SCAN_TASK_STAGES
};
