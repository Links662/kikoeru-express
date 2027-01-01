/**
 * 判断一个字符串中是否包含字母
 * @param {String} str
 */
const hasLetter = (str) => {
  for (let i in str) {
    let asc = str.charCodeAt(i);
    if ((asc >= 65 && asc <= 90 || asc >= 97 && asc <= 122)) {
      return true;
    }
  }
  return false;
};

/**
 * HVDB 的 SFW 字段只有明确为 true 时才视为全年龄。
 */
const nsfwFromSfwFlag = value => {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return normalized !== 'true';
};

module.exports = {
  hasLetter, nsfwFromSfwFlag
};
