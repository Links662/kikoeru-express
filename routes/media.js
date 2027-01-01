const express = require('express');
const router = express.Router();
const { findRootFolder } = require('../config');
const db = require('../database/db');
const { param } = require('express-validator');
const fs = require('fs');
const path = require('path');
const jschardet = require('jschardet');
const { getTrackList, isTrackId } = require('../filesystem/utils');
const { isValidRequest } = require('./utils/validate')

const loadWorkTracks = async (id) => {
  const work = await db.getWorkTrackLocation(id);
  if (!work) return null;

  const rootFolder = findRootFolder(work);
  if (!rootFolder) return { work, rootFolder: null, tracks: [] };

  return {
    work,
    rootFolder,
    tracks: await getTrackList(id, path.join(rootFolder.path, work.dir))
  };
};

const sendRootFolderError = (res, work) => res.status(500).send({
  error: `找不到根目录 #${work.root_folder_id}，请检查存储管理设置`
});

const sendTrackNotFound = res => res.status(404).send({
  error: '文件不存在，请刷新后重试'
});

const trackParams = [
  param('id').isInt(),
  param('track').custom(value => isTrackId(value) || /^[+-]?\d+$/.test(value))
];

// 请求标识只用于匹配服务端枚举的文件，绝不解码它来构造路径。
const findWorkTrack = (tracks, key) => isTrackId(key)
  ? tracks.find(track => track.trackId === key)
  : tracks[Number(key)]; // 保留历史数字媒体 URL 的兼容行为

router.get('/stream/:id/:track',
  trackParams,
  async (req, res) => {
    if(!isValidRequest(req, res)) return;

    const location = await loadWorkTracks(req.params.id);
    if (!location) return res.status(404).send({ error: '作品不存在' });
    if (!location.rootFolder) return sendRootFolderError(res, location.work);

    const track = findWorkTrack(location.tracks, req.params.track);
    if (!track) return sendTrackNotFound(res);

    const fileName = path.join(
      location.rootFolder.path,
      location.work.dir,
      track.subtitle || '',
      track.title
    );
    const extName = track.ext.toLowerCase();
    if (extName === '.txt' || extName === '.lrc') {
      const charset = jschardet.detect(await fs.promises.readFile(fileName)).encoding;
      res.setHeader('Content-Type', `text/plain; charset=${charset || 'utf-8'}`);
    }
    if (extName === '.flac') {
      // iOS 不支持 audio/x-flac
      res.setHeader('Content-Type', 'audio/flac');
    }

    res.sendFile(fileName);
});

router.get('/download/:id/:track',
  trackParams,
  async (req, res) => {
    if(!isValidRequest(req, res)) return;

    const location = await loadWorkTracks(req.params.id);
    if (!location) return res.status(404).send({ error: '作品不存在' });
    if (!location.rootFolder) return sendRootFolderError(res, location.work);

    const track = findWorkTrack(location.tracks, req.params.track);
    if (!track) return sendTrackNotFound(res);

    res.download(path.join(
      location.rootFolder.path,
      location.work.dir,
      track.subtitle || '',
      track.title
    ));
});

router.get('/check-lrc/:id/:track',
  trackParams,
  async (req, res) => {
    if(!isValidRequest(req, res)) return;

    const location = await loadWorkTracks(req.params.id);
    if (!location) return res.status(404).send({ error: '作品不存在' });
    if (!location.rootFolder) return sendRootFolderError(res, location.work);

    const track = findWorkTrack(location.tracks, req.params.track);
    if (!track) return sendTrackNotFound(res);

    const baseName = path.parse(track.title).name;
    const candidates = location.tracks.filter(trackItem => (
      trackItem.subtitle === track.subtitle &&
      trackItem.ext.toLowerCase() === '.lrc' &&
      path.parse(trackItem.title).name === baseName
    ));
    // 保持文件名主体的精确匹配，避免在大小写敏感的目录中给不同歌曲配上同一字幕。
    const lrcTrack = candidates.find(trackItem => trackItem.ext === '.lrc') || candidates[0];

    return res.send(lrcTrack
      ? { result: true, message: '找到歌词文件', hash: lrcTrack.hash }
      : { result: false, message: '不存在歌词文件', hash: '' });
});

module.exports = router;
