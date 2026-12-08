import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inferMediaType, walkDirectory } from '../src/libraries/libraryScanner.ts';

test('recursive media discovery reads hundreds of media paths across 100+ nested folders', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zy-share-walk-large-'));
  const expectedAudio = 105 * 7;
  const expectedVideo = 105 * 2;

  try {
    for (let artist = 0; artist < 105; artist += 1) {
      const albumDir = path.join(root, 'Artist_' + artist, 'Album_' + artist, 'Disc_01');
      fs.mkdirSync(albumDir, { recursive: true });

      for (let track = 0; track < 7; track += 1) {
        const extension = track % 2 === 0 ? '.mp3' : '.flac';
        fs.writeFileSync(path.join(albumDir, 'Track_' + track + extension), Buffer.alloc(0));
      }
      for (let video = 0; video < 2; video += 1) {
        fs.writeFileSync(path.join(albumDir, 'Clip_' + video + '.mp4'), Buffer.alloc(0));
      }
    }

    const result = await walkDirectory(root);
    const audioFiles = result.files.filter((file) => ['.mp3', '.flac'].includes(path.extname(file).toLowerCase()));
    const videoFiles = result.files.filter((file) => ['.mp4'].includes(path.extname(file).toLowerCase()));

    assert.equal(audioFiles.length, expectedAudio, 'all tracks in every nested album must be discovered');
    assert.equal(videoFiles.length, expectedVideo, 'all videos in every nested album must be discovered');
    assert.equal(result.files.length, expectedAudio + expectedVideo);
    assert.equal(result.foldersFound, 1 + 105 * 3, 'root plus every artist, album and disc directory must be counted');
    assert.equal(result.foldersScanned, result.foldersFound, 'every discovered directory must be visited');
    assert.deepEqual(result.errors, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('media classifier accepts commonly used FFmpeg audio and video containers', () => {
  assert.equal(inferMediaType('Música', '.ac3'), 'music');
  assert.equal(inferMediaType('Música', '.mka'), 'music');
  assert.equal(inferMediaType('Películas', '.mpeg'), 'movie');
  assert.equal(inferMediaType('Series', '.mkv'), 'episode');
  assert.equal(inferMediaType('Vídeos', '.wmv'), 'video');
  assert.equal(inferMediaType('Vídeos', '.3gp'), 'video');
});
