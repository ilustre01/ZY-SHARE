import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findSidecarSubtitles, inferMediaType, scanLibrary, walkDirectory } from '../src/libraries/libraryScanner.ts';
import { normalizeSubtitleLanguageCode, choosePreferredSubtitleIndex } from '../../shared/subtitleLanguages.ts';
import { chunkIntoRows } from '../../src/utils/carouselRows.ts';
import { closeDatabase, initDatabase } from '../src/database/db.ts';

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

test('media classifier accepts all four canonical library categories', () => {
  assert.equal(inferMediaType('Música', '.ac3'), 'music');
  assert.equal(inferMediaType('Música', '.mka'), 'music');
  assert.equal(inferMediaType('Películas', '.mpeg'), 'movie');
  assert.equal(inferMediaType('Series', '.mkv'), 'episode');
  assert.equal(inferMediaType('Vídeos musicales', '.mp4'), 'video');
  assert.equal(inferMediaType('Vídeos musicales', '.mkv'), 'video');
});

test('retired library labels remain scan-compatible without becoming selectable categories', () => {
  assert.equal(inferMediaType('Anime', '.mkv'), 'episode');
  assert.equal(inferMediaType('Documentales', '.mp4'), 'movie');
  assert.equal(inferMediaType('Vídeos personales', '.mp4'), 'video');
  assert.equal(inferMediaType('Fotografías', '.jpg'), 'photo');
  assert.equal(inferMediaType('Otras bibliotecas', '.mp4'), 'video');
});

test('full SQLite scan imports hundreds of songs and videos across 100+ folders and stays duplicate-free', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zy-share-scan-large-'));
  const musicRoot = path.join(tempRoot, 'Music');
  const videoRoot = path.join(tempRoot, 'Videos');
  const musicCount = 105 * 7;
  const videoCount = 105 * 2;
  const db = initDatabase(':memory:');

  const populate = (root: string, extension: string, filesPerFolder: number) => {
    for (let folder = 0; folder < 105; folder += 1) {
      const target = path.join(root, 'Artist_' + folder, 'Album_' + folder, 'Disc_01');
      fs.mkdirSync(target, { recursive: true });
      for (let item = 0; item < filesPerFolder; item += 1) {
        fs.writeFileSync(path.join(target, 'Media_' + item + extension), Buffer.alloc(0));
      }
    }
  };

  try {
    populate(musicRoot, '.mp3', 7);
    populate(videoRoot, '.mp4', 2);

    const musicLibraryId = Number(db.prepare(
      'INSERT INTO Libraries (name, category, folder_path) VALUES (?, ?, ?)'
    ).run('Stress Music', 'Música', musicRoot).lastInsertRowid);
    const videoLibraryId = Number(db.prepare(
      'INSERT INTO Libraries (name, category, folder_path) VALUES (?, ?, ?)'
    ).run('Stress Videos', 'Vídeos', videoRoot).lastInsertRowid);

    const musicScan = await scanLibrary(db, musicLibraryId, undefined, { queueMetadata: false });
    const videoScan = await scanLibrary(db, videoLibraryId, undefined, { queueMetadata: false });

    assert.equal(musicScan.status, 'completed');
    assert.equal(videoScan.status, 'completed');
    assert.equal(musicScan.foldersFound, 1 + 105 * 3);
    assert.equal(videoScan.foldersFound, 1 + 105 * 3);
    assert.equal(musicScan.filesDiscovered, musicCount);
    assert.equal(videoScan.filesDiscovered, videoCount);
    assert.equal(musicScan.addedFiles, musicCount);
    assert.equal(videoScan.addedFiles, videoCount);
    assert.equal(musicScan.processedFiles, musicCount);
    assert.equal(videoScan.processedFiles, videoCount);
    assert.equal(musicScan.pendingFiles, 0);
    assert.equal(videoScan.pendingFiles, 0);

    const musicRows = db.prepare(
      'SELECT COUNT(*) AS count FROM MediaFiles WHERE library_id = ? AND media_type = ? AND is_missing = 0'
    ).get(musicLibraryId, 'music') as { count: number };
    const videoRows = db.prepare(
      'SELECT COUNT(*) AS count FROM MediaFiles WHERE library_id = ? AND media_type = ? AND is_missing = 0'
    ).get(videoLibraryId, 'video') as { count: number };
    assert.equal(musicRows.count, musicCount);
    assert.equal(videoRows.count, videoCount);

    const repeatMusicScan = await scanLibrary(db, musicLibraryId, undefined, { queueMetadata: false });
    const repeatVideoScan = await scanLibrary(db, videoLibraryId, undefined, { queueMetadata: false });
    assert.equal(repeatMusicScan.addedFiles, 0, 'a repeated music scan must not insert duplicates');
    assert.equal(repeatVideoScan.addedFiles, 0, 'a repeated video scan must not insert duplicates');
    assert.equal((db.prepare('SELECT COUNT(*) AS count FROM MediaFiles WHERE library_id = ?').get(musicLibraryId) as { count: number }).count, musicCount);
    assert.equal((db.prepare('SELECT COUNT(*) AS count FROM MediaFiles WHERE library_id = ?').get(videoLibraryId) as { count: number }).count, videoCount);
  } finally {
    closeDatabase(db);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('sidecar subtitles match only their exact video stem and normalize language suffixes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zy-share-sidecar-'));
  try {
    const video = path.join(root, 'The Equalizer (2014).mkv');
    const names = [
      'The Equalizer (2014).srt',
      'The Equalizer (2014).es.srt',
      'The Equalizer (2014).spa.srt',
      'The Equalizer (2014).eng.forced.ass',
      'The Equalizer (2014) Extra.es.srt',
      'Another Movie.es.srt',
    ];
    for (const name of names) fs.writeFileSync(path.join(root, name), 'subtitle');
    const tracks = findSidecarSubtitles(video, new Map([[root, names.map((name) => path.join(root, name))]]));
    assert.equal(tracks.length, 4);
    assert.deepEqual(tracks.map((track) => track.lang), ['', 'es', 'es', 'en']);
    assert.ok(tracks.some((track) => track.label.includes('FORCED')));
    assert.ok(tracks.every((track) => track.path.toLowerCase().endsWith('.srt') || track.path.toLowerCase().endsWith('.ass')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('subtitle language aliases select the configured language and fall back safely', () => {
  const tracks = [
    { lang: 'en', label: 'English' },
    { lang: 'spa', label: 'Español' },
    { lang: '', label: 'Predeterminado' },
  ];
  assert.equal(normalizeSubtitleLanguageCode('spa'), 'es');
  assert.equal(normalizeSubtitleLanguageCode('eng'), 'en');
  assert.equal(choosePreferredSubtitleIndex(tracks, 'es'), 1);
  assert.equal(choosePreferredSubtitleIndex(tracks, 'fr'), 2);
  assert.equal(choosePreferredSubtitleIndex([{ lang: 'en' }], 'es'), 0);
  assert.equal(choosePreferredSubtitleIndex([], 'es'), null);
});

test('catalogue rows contain at most five consecutive items and preserve their order', () => {
  const values = Array.from({ length: 12 }, (_, index) => index + 1);
  const rows = chunkIntoRows(values, 5);
  assert.deepEqual(rows, [[1, 2, 3, 4, 5], [6, 7, 8, 9, 10], [11, 12]]);
  assert.deepEqual(chunkIntoRows([], 5), []);
  assert.deepEqual(chunkIntoRows(values.slice(0, 3), 5), [[1, 2, 3]]);
});
