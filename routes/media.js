const express = require('express');
const router = express.Router();
const { findRootFolder } = require('../config');
const db = require('../database/db');
const { param } = require('express-validator');
const fs = require('fs');
const path = require('path');
const jschardet = require('jschardet');
const { getTrackList } = require('../filesystem/utils');
const { isValidRequest } = require('./utils/validate')

const loadWorkTracks = async (id) => {
  const work = await db.knex('t_work')
    .select('root_folder_id', 'dir')
    .where('id', '=', id)
    .first();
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

const sendTrackIndexError = res => res.status(404).send({
  error: '文件索引不存在，请刷新后重试'
});

router.get('/stream/:id/:index',
  param('id').isInt(),
  param('index').isInt(),
  async (req, res) => {
    if(!isValidRequest(req, res)) return;

    const location = await loadWorkTracks(req.params.id);
    if (!location) return res.status(404).send({ error: '作品不存在' });
    if (!location.rootFolder) return sendRootFolderError(res, location.work);

    const track = location.tracks[Number(req.params.index)];
    if (!track) return sendTrackIndexError(res);

    const fileName = path.join(
      location.rootFolder.path,
      location.work.dir,
      track.subtitle || '',
      track.title
    );
    const extName = path.extname(fileName);
    if (extName === '.txt' || extName === '.lrc') {
      const charset = jschardet.detect(fs.readFileSync(fileName)).encoding;
      if (charset) {
        res.setHeader('Content-Type', `text/plain; charset=${charset}`);
      }
    }
    if (extName === '.flac') {
      // iOS 不支持 audio/x-flac
      res.setHeader('Content-Type', 'audio/flac');
    }

    res.sendFile(fileName);
});

router.get('/download/:id/:index',
  param('id').isInt(),
  param('index').isInt(),
  async (req, res) => {
    if(!isValidRequest(req, res)) return;

    const location = await loadWorkTracks(req.params.id);
    if (!location) return res.status(404).send({ error: '作品不存在' });
    if (!location.rootFolder) return sendRootFolderError(res, location.work);

    const track = location.tracks[Number(req.params.index)];
    if (!track) return sendTrackIndexError(res);

    res.download(path.join(
      location.rootFolder.path,
      location.work.dir,
      track.subtitle || '',
      track.title
    ));
});

router.get('/check-lrc/:id/:index',
  param('id').isInt(),
  param('index').isInt(),
  async (req, res) => {
    if(!isValidRequest(req, res)) return;

    const location = await loadWorkTracks(req.params.id);
    if (!location) return res.status(404).send({ error: '作品不存在' });
    if (!location.rootFolder) return sendRootFolderError(res, location.work);

    const track = location.tracks[Number(req.params.index)];
    if (!track) return sendTrackIndexError(res);

    const lrcFileName = `${path.parse(track.title).name}.lrc`;
    const lrcTrack = location.tracks.find(trackItem => (
      trackItem.title === lrcFileName &&
      trackItem.subtitle === track.subtitle
    ));

    return res.send(lrcTrack
      ? { result: true, message: '找到歌词文件', hash: lrcTrack.hash }
      : { result: false, message: '不存在歌词文件', hash: '' });
});

module.exports = router;
