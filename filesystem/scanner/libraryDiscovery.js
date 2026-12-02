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
  const list = [];
  for (const rootFolder of config.rootFolders) {
    for await (const folder of getFolderList(rootFolder, '', 0, reporter.main)) {
      list.push(folder);
    }
  }
  reporter.main(`共找到 ${list.length} 个音声文件夹.`, { type: 'entry' });
  return list;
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
