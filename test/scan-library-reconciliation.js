const assert = require('assert').strict;
const fs = require('fs');
const os = require('os');
const path = require('path');

const { config } = require('../config');
const { coverFilePath } = require('../filesystem/utils');
const { collectAllFolders } = require('../filesystem/scanner/libraryDiscovery');
const { runCleanupStep } = require('../filesystem/scanner/libraryReconciliation');
const createMetadataDb = require('./helpers/metadata-db');

describe('per-root library scan cleanup', function () {
  let tempDir;
  let database;
  let previousRootFolders;
  let previousCoverDir;
  let trustedRoot;
  let otherRoot;

  beforeEach(async function () {
    previousRootFolders = config.rootFolders;
    previousCoverDir = config.coverFolderDir;
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'kikoeru-scan-reconciliation-'));
    trustedRoot = { id: 1, name: 'trusted', path: path.join(tempDir, 'trusted') };
    otherRoot = { id: 2, name: 'other', path: path.join(tempDir, 'other') };
    config.rootFolders = [trustedRoot, otherRoot];
    config.coverFolderDir = path.join(tempDir, 'covers');
    await fs.promises.mkdir(path.join(trustedRoot.path, 'nested', 'RJ100001'), { recursive: true });
    await fs.promises.mkdir(otherRoot.path);
    await fs.promises.mkdir(config.coverFolderDir);

    database = await createMetadataDb();
    await database.schema
      .createTable('t_review', table => table.integer('work_id'))
      .createTable('t_history', table => table.integer('work_id'))
      .createTable('t_favourite', table => {
        table.string('field');
        table.string('item_id');
      });
  });

  afterEach(async function () {
    config.rootFolders = previousRootFolders;
    config.coverFolderDir = previousCoverDir;
    if (database) await database.destroy();
    if (tempDir) await fs.promises.rm(tempDir, { recursive: true, force: true });
  });

  it('keeps works and covers for a readable empty root while cleaning a confirmed root', async function () {
    const rows = [
      { id: 100001, root_folder_id: 1, dir: path.join('nested', 'RJ100001') },
      { id: 100002, root_folder_id: 1, dir: path.join('nested', 'RJ100002') },
      { id: 100003, root_folder_id: 2, dir: 'RJ100003' },
      { id: 100004, root_folder_id: 3, dir: 'RJ100004' }
    ];
    await database('t_circle').insert({ id: 1, name: 'Circle' });
    await database('t_work').insert(rows.map(row => ({ ...row, title: row.dir, circle_id: 1 })));
    const workIds = rows.map(({ id }) => ({ work_id: id }));
    await database('t_review').insert(workIds);
    await database('t_history').insert(workIds);
    await Promise.all(rows.map(({ id }) => fs.promises.writeFile(coverFilePath(id, 'main'), 'cover')));

    const { folderList, confirmedRootFolders } = await collectAllFolders();
    assert.deepEqual(folderList.map(folder => folder.id), [100001]);
    assert.deepEqual([...confirmedRootFolders], [[trustedRoot.id, trustedRoot.path]]);
    assert.equal(await runCleanupStep(confirmedRootFolders, new Set(), database), 1);

    const keptIds = [100001, 100003, 100004];
    assert.deepEqual(await database('t_work').orderBy('id').pluck('id'), keptIds);
    assert.deepEqual(await database('t_review').orderBy('work_id').pluck('work_id'), keptIds);
    assert.deepEqual(await database('t_history').orderBy('work_id').pluck('work_id'), keptIds);
    assert.deepEqual(
      (await fs.promises.readdir(config.coverFolderDir)).sort(),
      keptIds.map(id => path.basename(coverFilePath(id, 'main')))
    );
  });

  it('continues discovery when a configured root is unavailable', async function () {
    config.rootFolders = [{ ...otherRoot, path: path.join(tempDir, 'offline') }, trustedRoot];

    const { folderList, confirmedRootFolders } = await collectAllFolders();
    assert.deepEqual(folderList.map(folder => folder.id), [100001]);
    assert.deepEqual([...confirmedRootFolders], [[trustedRoot.id, trustedRoot.path]]);
  });

  it('does not confirm a root whose traversal skipped an inaccessible entry', async function () {
    const blockedPath = path.join(otherRoot.path, 'blocked');
    await fs.promises.mkdir(blockedPath);
    await fs.promises.mkdir(path.join(otherRoot.path, 'RJ100003'));
    const originalStat = fs.promises.stat;
    fs.promises.stat = async (entry, ...args) => {
      if (entry === blockedPath) {
        throw Object.assign(new Error('Cannot access folder'), { code: 'EPERM', path: entry });
      }
      return originalStat(entry, ...args);
    };

    try {
      const { folderList, confirmedRootFolders } = await collectAllFolders();
      assert.deepEqual(folderList.map(folder => folder.id), [100001, 100003]);
      assert.deepEqual([...confirmedRootFolders], [[trustedRoot.id, trustedRoot.path]]);
    } finally {
      fs.promises.stat = originalStat;
    }
  });
});
