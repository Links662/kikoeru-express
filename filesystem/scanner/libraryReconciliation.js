const fs = require('fs');
const path = require('path');

const db = require('../../database/db');
const { deleteCoverImageFromDisk } = require('../utils');
const { formatRJLabel } = require('../../utils/workId');
const { config, findRootFolder } = require('../../config');
const reporter = require('./reporter');

const isWorkPathMissing = workPath => {
  try {
    fs.statSync(workPath);
    return false;
  } catch (err) {
    // 权限或 I/O 错误不代表作品已删除。
    return err.code === 'ENOENT' || err.code === 'ENOTDIR';
  }
};

const performCleanup = async (
  confirmedRootFolders,
  protectedWorkIds,
  database
) => {
  const removedWorkIds = [];
  let orphanCounts = { tagCount: 0, circleCount: 0, vaCount: 0 };

  await database.transaction(async trx => {
    const works = await trx('t_work').select('id', 'root_folder_id', 'dir');
    for (const work of works) {
      if (protectedWorkIds.has(work.id)) continue;

      // 未配置或未确认的根目录没有足够证据进行删除，仍允许之前的路径重映射。
      const rootFolder = findRootFolder(work);
      if (!rootFolder || confirmedRootFolders.get(rootFolder.id) !== rootFolder.path) continue;

      if (isWorkPathMissing(path.join(rootFolder.path, work.dir))) {
        await db.removeWork(work.id, trx);
        removedWorkIds.push(work.id);
      }
    }

    orphanCounts = await db.cleanupOrphanEntities(trx);
  });

  for (const workId of removedWorkIds) {
    reporter.main(
      `[${formatRJLabel(workId)}] 删除失效作品记录`,
      {
        level: 'warn',
        type: 'entry'
      }
    );
  }

  // 数据库提交成功后再删除文件，避免事务回滚时封面已经丢失。
  for (const workId of removedWorkIds) {
    try {
      await deleteCoverImageFromDisk(workId);
    } catch (err) {
      if (err && err.code !== 'ENOENT') {
        reporter.startTask(workId);
        reporter.forWork(workId).error(
          `在删除封面过程中出错: ${err.message}`,
          {
            level: 'error',
            type: 'entry'
          }
        );
        reporter.finishTask(workId, 'failed');
      }
    }
  }

  return {
    removedWorkCount: removedWorkIds.length,
    ...orphanCounts
  };
};

const runCleanupStep = async (confirmedRootFolders, protectedWorkIds = new Set(), database = db.knex) => {
  if (confirmedRootFolders.size === 0) {
    reporter.main('本次未确认任何媒体根目录，为避免误删已跳过清理.', {
      level: 'warn',
      type: 'entry'
    });
    return 0;
  }

  reporter.main('清理本地不再存在的音声的数据与封面图片...', {
    type: 'entry'
  });
  const result = await performCleanup(confirmedRootFolders, protectedWorkIds, database);
  reporter.main(
    `清理完成，共清理 ${result.removedWorkCount} 个失效作品、${result.tagCount} 个孤立标签、${result.vaCount} 个孤立声优和 ${result.circleCount} 个孤立社团.`,
    {
      level: 'success',
      type: 'entry'
    }
  );
  return result.removedWorkCount;
};

const planMovedWorkRemap = ({
  works,
  folderList,
  rootFolders,
  pathExists = fs.existsSync
}) => {
  const candidatesByWorkId = new Map();
  for (const folder of folderList) {
    if (!candidatesByWorkId.has(folder.id)) {
      candidatesByWorkId.set(folder.id, []);
    }
    candidatesByWorkId.get(folder.id).push(folder);
  }

  const remaps = [];
  const ambiguous = [];

  for (const work of works) {
    const currentRootFolder = rootFolders.find(
      rootFolder => rootFolder.id === Number(work.root_folder_id)
    );
    const currentPath = currentRootFolder
      ? path.join(currentRootFolder.path, work.dir)
      : null;

    if (currentPath && pathExists(currentPath)) continue;

    const candidates = candidatesByWorkId.get(work.id) || [];
    if (candidates.length === 1) {
      const target = candidates[0];
      const targetRootFolder = rootFolders.find(
        rootFolder => rootFolder.id === Number(target.rootFolderId)
      );
      if (targetRootFolder) {
        remaps.push({
          work,
          target,
          currentRootFolder,
          targetRootFolder
        });
      }
    } else if (candidates.length > 1) {
      ambiguous.push({ work, candidates, currentRootFolder });
    }
  }

  return { remaps, ambiguous };
};

const remapMovedWorks = async (folderList) => {
  const works = await db.knex('t_work')
    .select('id', 'root_folder_id', 'dir');
  const { remaps, ambiguous } = planMovedWorkRemap({
    works,
    folderList,
    rootFolders: config.rootFolders
  });

  if (remaps.length > 0) {
    await db.knex.transaction(async trx => {
      for (const { work, target } of remaps) {
        const updated = await trx('t_work')
          .where({
            id: work.id,
            root_folder_id: work.root_folder_id,
            dir: work.dir
          })
          .update({
            root_folder_id: target.rootFolderId,
            dir: target.relativePath
          });
        if (updated !== 1) {
          throw new Error(
            `作品 ${formatRJLabel(work.id)} 的路径在扫描期间发生变化，已中止重映射.`
          );
        }
      }
    });
  }

  for (const { work } of remaps) {
    reporter.forWork(work.id).detail(
      '已重映射作品目录',
      { type: 'entry' }
    );
  }
  for (const { work, candidates } of ambiguous) {
    reporter.forWork(work.id).warn(
      `原路径不存在，发现 ${candidates.length} 个候选目录，保留原记录等待人工处理`,
      { level: 'warn', type: 'entry' }
    );
  }

  return {
    remappedCount: remaps.length,
    protectedWorkIds: new Set(ambiguous.map(item => item.work.id))
  };
};

module.exports = {
  planMovedWorkRemap,
  remapMovedWorks,
  runCleanupStep
};
