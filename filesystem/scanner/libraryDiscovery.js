const { getFolderList } = require('../utils');
const { config } = require('../../config');
const reporter = require('./reporter');

const uniqueArr = (arr) => {
  const uniqueList = [];
  const duplicate = {};

  for (let index = 0; index < arr.length; index++) {
    for (let next = index + 1; next < arr.length; next++) {
      if (arr[index].id === arr[next].id) {
        duplicate[arr[index].id] = duplicate[arr[index].id] || [];
        duplicate[arr[index].id].push(arr[index]);
        ++index;
      }
    }
    uniqueList.push(arr[index]);
  }

  return {
    uniqueArr: uniqueList,
    duplicate
  };
};

const collectAllFolders = async () => {
  reporter.main('收集音声文件夹', { type: 'section' });
  const folderList = [];
  const confirmedRootFolders = new Map();
  for (const rootFolder of config.rootFolders) {
    const startCount = folderList.length;
    let incomplete = false;
    const markIncomplete = () => { incomplete = true; };
    const label = rootFolder.name || rootFolder.path;
    try {
      for await (const folder of getFolderList(rootFolder, '', 0, reporter.main, markIncomplete)) {
        folderList.push(folder);
      }
    } catch (err) {
      markIncomplete();
      reporter.main(`扫描媒体根目录「${label}」失败: ${err.message}`, {
        level: 'warn',
        type: 'entry'
      });
    }

    if (!incomplete && folderList.length > startCount) {
      confirmedRootFolders.set(rootFolder.id, rootFolder.path);
    } else {
      const reason = incomplete ? '未完成目录扫描' : '未找到作品目录';
      reporter.main(`媒体根目录「${label}」${reason}，跳过此根目录的清理.`, {
        level: 'warn',
        type: 'entry'
      });
    }
  }
  reporter.main(`共找到 ${folderList.length} 个音声文件夹.`, { type: 'entry' });
  return { folderList, confirmedRootFolders };
};

const handleDeduplication = (folderList) => {
  const { uniqueArr: uniqueList, duplicate } = uniqueArr(folderList);
  const duplicateNum = folderList.length - uniqueList.length;

  if (duplicateNum > 0) {
    reporter.main(`发现 ${duplicateNum} 个重复的音声文件夹.`, {
      level: 'warn',
      type: 'entry'
    });
    Object.keys(duplicate).forEach((key) => {
      reporter.forWork(key).warn('存在多个音声文件夹', {
        level: 'warn',
        type: 'entry'
      });
    });
  }
  return { uniqueFolderList: uniqueList, duplicateNum };
};

module.exports = {
  collectAllFolders,
  handleDeduplication
};
