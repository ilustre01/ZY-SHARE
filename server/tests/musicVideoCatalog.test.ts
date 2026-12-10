import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { MUSIC_GENRES, VIDEO_GENRES } from '../../shared/musicVideoGenres.ts';
import {
  classifyGenreNames,
  extractMusicVideoIdentity,
  normalizeMusicMatchKey,
  setManualMediaGenres,
  syncMusicVideoMetadata,
} from '../src/libraries/musicVideoCatalog.ts';

function createCatalogDb(applyUnifiedGenreMigration = true): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE Users (id INTEGER PRIMARY KEY)');
  db.exec('CREATE TABLE Libraries (id INTEGER PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT \'Otros\')');
  db.prepare('INSERT INTO Libraries (id, name, category) VALUES (1, ?, ?)').run('Videoclips', 'Videos musicales');
  db.exec('CREATE TABLE MediaFiles (id INTEGER PRIMARY KEY, media_type TEXT NOT NULL, library_id INTEGER NOT NULL DEFAULT 1)');
  const migration = readFileSync(new URL('../migrations/009_music_video_catalog.sql', import.meta.url), 'utf8');
  db.exec(migration);
  const typeOverrideMigration = readFileSync(new URL('../migrations/010_music_video_type_overrides.sql', import.meta.url), 'utf8');
  db.exec(typeOverrideMigration);
  if (applyUnifiedGenreMigration) {
    const unifiedGenreMigration = readFileSync(new URL('../migrations/011_unified_music_video_genres.sql', import.meta.url), 'utf8');
    db.exec(unifiedGenreMigration);
  }
  return db;
}

test('music and music-video sections share the same built-in genre taxonomy', () => {
  assert.deepEqual(VIDEO_GENRES, MUSIC_GENRES);
  const db = createCatalogDb();
  try {
    const music = db.prepare(
      "SELECT name FROM MusicVideoGenres WHERE scope = 'music' AND is_custom = 0 ORDER BY sort_order, name"
    ).all() as Array<{ name: string }>;
    const videos = db.prepare(
      "SELECT name FROM MusicVideoGenres WHERE scope = 'video' AND is_custom = 0 ORDER BY sort_order, name"
    ).all() as Array<{ name: string }>;
    assert.deepEqual(videos.map((row) => row.name), music.map((row) => row.name));
  } finally {
    db.close();
  }
});

test('genre unification preserves existing media assignments and genre IDs', () => {
  const db = createCatalogDb(false);
  try {
    const existing = db.prepare(
      "SELECT id FROM MusicVideoGenres WHERE scope = 'music' AND name = 'Instrumental'"
    ).get() as { id: number };
    db.prepare("INSERT INTO MediaFiles (id, media_type) VALUES (77, 'music')").run();
    db.prepare("INSERT INTO MediaGenreAssignments (media_file_id, genre_id, source) VALUES (77, ?, 'manual')")
      .run(existing.id);

    const migration = readFileSync(new URL('../migrations/011_unified_music_video_genres.sql', import.meta.url), 'utf8');
    db.exec(migration);

    const assignment = db.prepare(
      'SELECT a.genre_id, a.source, g.name FROM MediaGenreAssignments a JOIN MusicVideoGenres g ON g.id = a.genre_id WHERE a.media_file_id = 77'
    ).get() as { genre_id: number; source: string; name: string };
    assert.deepEqual({ ...assignment }, { genre_id: existing.id, source: 'manual', name: 'Música instrumental' });
  } finally {
    db.close();
  }
});

test('genre tags classify only known genres and understand common aliases', () => {
  assert.deepEqual(
    classifyGenreNames('Reggaeton; R&B; hiphop; experimental-noise', [
      'Reguetón', 'R&B', 'Hip-Hop', 'Jazz',
    ]),
    ['Reguetón', 'R&B', 'Hip-Hop'],
  );
  assert.deepEqual(classifyGenreNames('unknown-new-style', ['Pop', 'Rock']), []);
  assert.deepEqual(classifyGenreNames('(17);(14);(32)', ['Rock', 'R&B', 'Música clásica']), ['Rock', 'R&B', 'Música clásica']);
  assert.deepEqual(classifyGenreNames('(31);(33);(35);(52)', ['Música electrónica', 'Música instrumental', 'House']), ['Música electrónica', 'Música instrumental', 'House']);
});

test('audio/video tags are read as title, artist, album and year', () => {
  assert.deepEqual(extractMusicVideoIdentity({
    title: 'Mi Canción',
    artist: 'Artista Uno',
    album: 'Disco Uno',
    date: '2026',
  }), {
    title: 'Mi Canción',
    artist: 'Artista Uno',
    album: 'Disco Uno',
    year: '2026',
  });
  assert.equal(normalizeMusicMatchKey('  Artista Á & B  '), 'artista a and b');
  assert.deepEqual(extractMusicVideoIdentity({ title: 'Sin intérprete' }), {
    title: 'Sin intérprete',
    artist: '',
    album: '',
    year: '',
  });
  assert.equal(extractMusicVideoIdentity({ title: 'Tema', album_artist: 'Artista del álbum' }).artist, 'Artista del álbum');
});

test('exact unique title and artist matches link one song to one music video', () => {
  const db = createCatalogDb();
  try {
    db.prepare('INSERT INTO MediaFiles (id, media_type) VALUES (1, ?), (2, ?)').run('music', 'video');
    syncMusicVideoMetadata(db, 1, 'music', { title: 'Mi Tema', artist: 'Artista Uno', genre: 'Reggaeton' });
    syncMusicVideoMetadata(db, 2, 'video', { title: 'Mi Tema', artist: 'Artista Uno', genre: 'Reggaeton', video_type: 'official video' });

    const link = db.prepare('SELECT song_media_id, video_media_id FROM MusicVideoLinks').get() as
      | { song_media_id: number; video_media_id: number } | undefined;
    assert.deepEqual(link ? { ...link } : undefined, { song_media_id: 1, video_media_id: 2 });

    const videoType = db.prepare('SELECT music_video_type FROM MediaFiles WHERE id = 2').get() as { music_video_type: string };
    assert.equal(videoType.music_video_type, 'Videoclips oficiales');

    const assigned = db.prepare(
      "SELECT g.name FROM MediaGenreAssignments a JOIN MusicVideoGenres g ON g.id = a.genre_id WHERE a.media_file_id = 2"
    ).all() as Array<{ name: string }>;
    assert.deepEqual(assigned.map((row) => row.name), ['Reguetón']);
  } finally {
    db.close();
  }
});

test('ambiguous duplicate title/artist records are not automatically linked', () => {
  const db = createCatalogDb();
  try {
    db.prepare('INSERT INTO MediaFiles (id, media_type) VALUES (1, ?), (2, ?), (3, ?)').run('music', 'video', 'video');
    syncMusicVideoMetadata(db, 1, 'music', { title: 'Tema', artist: 'Artista' });
    syncMusicVideoMetadata(db, 2, 'video', { title: 'Tema', artist: 'Artista' });
    syncMusicVideoMetadata(db, 3, 'video', { title: 'Tema', artist: 'Artista' });
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM MusicVideoLinks').get()?.total, 0);
  } finally {
    db.close();
  }
});

test('manual genre and video-type decisions survive later metadata probes', () => {
  const db = createCatalogDb();
  try {
    db.prepare('INSERT INTO MediaFiles (id, media_type) VALUES (1, ?), (2, ?)').run('music', 'video');
    const rock = db.prepare("SELECT id FROM MusicVideoGenres WHERE scope = 'music' AND name = 'Rock'").get() as { id: number };
    const rap = db.prepare("SELECT id FROM MusicVideoGenres WHERE scope = 'video' AND name = 'Rap'").get() as { id: number };
    setManualMediaGenres(db, 1, 'music', [rock.id]);
    setManualMediaGenres(db, 2, 'video', [rap.id]);
    db.prepare("UPDATE MediaFiles SET music_video_type = 'Visualizers' WHERE id = 2").run();

    syncMusicVideoMetadata(db, 1, 'music', { title: 'Canción', artist: 'Artista', genre: 'Reggaeton' });
    syncMusicVideoMetadata(db, 2, 'video', { title: 'Clip', artist: 'Artista', genre: 'Reggaeton', video_type: 'official video' });

    const musicGenres = db.prepare(
      "SELECT g.name FROM MediaGenreAssignments a JOIN MusicVideoGenres g ON g.id = a.genre_id WHERE a.media_file_id = 1"
    ).all() as Array<{ name: string }>;
    assert.deepEqual(musicGenres.map((row) => row.name), ['Rock']);
    const videoGenres = db.prepare(
      "SELECT g.name FROM MediaGenreAssignments a JOIN MusicVideoGenres g ON g.id = a.genre_id WHERE a.media_file_id = 2"
    ).all() as Array<{ name: string }>;
    assert.deepEqual(videoGenres.map((row) => row.name), ['Rap']);
    const type = db.prepare('SELECT music_video_type FROM MediaFiles WHERE id = 2').get() as { music_video_type: string };
    assert.equal(type.music_video_type, 'Visualizers');
  } finally {
    db.close();
  }
});

test('generic videos are excluded from automatic music genres and song matching', () => {
  const db = createCatalogDb();
  try {
    db.prepare('INSERT INTO Libraries (id, name, category) VALUES (2, ?, ?)').run('Vídeos personales', 'Otros');
    db.prepare('INSERT INTO MediaFiles (id, media_type, library_id) VALUES (11, ?, 1), (12, ?, 2)').run('music', 'video');
    syncMusicVideoMetadata(db, 11, 'music', { title: 'Mi Tema', artist: 'Artista', genre: 'Rock' });
    syncMusicVideoMetadata(db, 12, 'video', { title: 'Mi Tema', artist: 'Artista', genre: 'Rock' });

    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM MusicVideoMetadataIndex WHERE media_file_id = 12').get()?.total, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM MediaGenreAssignments WHERE media_file_id = 12').get()?.total, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM MusicVideoLinks').get()?.total, 0);

    const rock = db.prepare("SELECT id FROM MusicVideoGenres WHERE scope = 'video' AND name = 'Rock'").get() as { id: number };
    setManualMediaGenres(db, 12, 'video', [rock.id]);
    syncMusicVideoMetadata(db, 12, 'video', { title: 'Mi Tema', artist: 'Artista', genre: 'Rock' });
    assert.equal(db.prepare('SELECT source FROM MusicVideoLinks WHERE song_media_id = 11').get()?.source, 'automatic');
  } finally {
    db.close();
  }
});

test('manual video type clearing is preserved during later metadata scans', () => {
  const db = createCatalogDb();
  try {
    db.prepare("INSERT INTO MediaFiles (id, media_type, music_video_type) VALUES (21, 'video', '')").run();
    db.prepare('INSERT INTO MediaVideoTypeOverrides (media_file_id) VALUES (21)').run();
    syncMusicVideoMetadata(db, 21, 'video', {
      title: 'Clip', artist: 'Artista', genre: 'Pop', video_type: 'official video',
    });
    const row = db.prepare('SELECT music_video_type FROM MediaFiles WHERE id = 21').get() as { music_video_type: string };
    assert.equal(row.music_video_type, '');
  } finally {
    db.close();
  }
});

test('a manually removed music-video relation is not recreated by future scans', () => {
  const db = createCatalogDb();
  try {
    db.prepare('INSERT INTO MediaFiles (id, media_type) VALUES (1, ?), (2, ?)').run('music', 'video');
    const songTags = { title: 'Tema sin enlace', artist: 'Artista' };
    const videoTags = { title: 'Tema sin enlace', artist: 'Artista' };
    syncMusicVideoMetadata(db, 1, 'music', songTags);
    syncMusicVideoMetadata(db, 2, 'video', videoTags);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM MusicVideoLinks').get()?.total, 1);

    db.prepare('DELETE FROM MusicVideoLinks WHERE song_media_id = ?').run(1);
    db.prepare('INSERT INTO MusicVideoLinkOverrides (media_file_id) VALUES (1), (2)').run();
    syncMusicVideoMetadata(db, 1, 'music', songTags);
    syncMusicVideoMetadata(db, 2, 'video', videoTags);

    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM MusicVideoLinks').get()?.total, 0);
  } finally {
    db.close();
  }
});
