import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inferMediaType } from '../src/libraries/libraryScanner.ts';
import { findMovieArtworkForFile, findSidecarArtwork } from '../src/media/ffprobeService.ts';
import { initDatabase } from '../src/database/db.ts';

test('poster images are treated as sidecar artwork, not independent media entries', () => {
  assert.equal(inferMediaType('Películas', '.jpg'), null);
  assert.equal(inferMediaType('Series', '.png'), null);
  assert.equal(inferMediaType('Anime', '.webp'), null);
  assert.equal(inferMediaType('Música', '.jpeg'), null);
  assert.equal(inferMediaType('Fotografías', '.jpg'), 'photo');
  assert.equal(inferMediaType('Fotos personales', '.png'), 'photo');
  assert.equal(inferMediaType('Películas', '.mp4'), 'movie');
  assert.equal(inferMediaType('Series', '.mkv'), 'episode');
});

test('sidecar artwork selection is case-insensitive and follows poster priority', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zy-share-artwork-'));
  try {
    fs.writeFileSync(path.join(root, 'folder.jpg'), 'folder');
    fs.writeFileSync(path.join(root, 'POSTER.PNG'), 'poster');
    fs.mkdirSync(path.join(root, 'cover.jpg'));

    assert.equal(findSidecarArtwork(root, 'movie'), path.join(root, 'POSTER.PNG'));
    assert.equal(findSidecarArtwork(root, 'series'), path.join(root, 'POSTER.PNG'));
    assert.equal(findSidecarArtwork(root, 'season'), path.join(root, 'POSTER.PNG'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('movie poster detection also matches an image sharing the movie filename', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zy-share-movie-artwork-'));
  try {
    const movie = path.join(root, 'Feature Film (2024).mkv');
    const cover = path.join(root, 'Feature Film (2024).jpg');
    fs.writeFileSync(movie, 'video fixture');
    fs.writeFileSync(cover, 'cover fixture');
    fs.writeFileSync(path.join(root, 'poster.jpg'), 'generic poster');

    assert.equal(findMovieArtworkForFile(movie), cover);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('season poster migration is additive and available in a fresh SQLite schema', () => {
  const db = initDatabase(':memory:');
  try {
    const columns = db.prepare('PRAGMA table_info(Seasons)').all() as Array<{ name: string; dflt_value: string | null }>;
    const poster = columns.find((column) => column.name === 'poster_path');
    assert.ok(poster, 'Seasons.poster_path must be created by the migration');
    assert.equal(poster.dflt_value, "''");
  } finally {
    db.close();
  }
});
