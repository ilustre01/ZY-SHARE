import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { closeDatabase, initDatabase } from '../src/database/db.ts';

function tableExists(db: DatabaseSync, table: string): boolean {
  return Boolean(db.prepare(
    "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?"
  ).get(table));
}

test('startup repairs a damaged critical catalogue schema without replacing user media or favorites', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zy-share-schema-repair-'));
  const dbPath = path.join(tempRoot, 'zy-share.db');

  let db = initDatabase(dbPath);
  try {
    const role = db.prepare("SELECT id FROM Roles WHERE name = 'Usuario'").get() as { id: number };
    const userId = Number(db.prepare(
      'INSERT INTO Users (username, display_name, password_hash, role_id) VALUES (?, ?, ?, ?)'
    ).run('schema-user', 'Schema User', 'test-hash', role.id).lastInsertRowid);
    const libraryId = Number(db.prepare(
      'INSERT INTO Libraries (name, category, folder_path) VALUES (?, ?, ?)'
    ).run('Música', 'Música', path.join(tempRoot, 'music')).lastInsertRowid);
    const mediaId = Number(db.prepare(
      'INSERT INTO MediaFiles (library_id, file_path, file_name, relative_path, media_type, extension, mime_type) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(libraryId, path.join(tempRoot, 'music', 'tema.mp3'), 'tema.mp3', 'tema.mp3', 'music', '.mp3', 'audio/mpeg').lastInsertRowid);
    const pop = db.prepare(
      "SELECT id FROM MusicVideoGenres WHERE scope = 'music' AND name = 'Pop'"
    ).get() as { id: number };
    db.prepare(
      "INSERT INTO MediaGenreAssignments (media_file_id, genre_id, source) VALUES (?, ?, 'manual')"
    ).run(mediaId, pop.id);
    db.prepare(
      "INSERT INTO Favorites (user_id, target_type, target_id) VALUES (?, 'media', ?)"
    ).run(userId, mediaId);
  } finally {
    closeDatabase(db);
  }

  // Simulate an old installation whose migration ledger says the schema is
  // current even though several support tables and the migrated column vanished.
  const damaged = new DatabaseSync(dbPath);
  try {
    damaged.exec(`
      DROP TABLE PlaybackHistory;
      DROP TABLE MediaGenreOverrides;
      DROP TABLE MusicVideoLinks;
      DROP TABLE MusicVideoLinkOverrides;
      DROP TABLE MediaVideoTypeOverrides;
      ALTER TABLE MediaFiles DROP COLUMN music_video_type;
    `);
  } finally {
    damaged.close();
  }

  db = initDatabase(dbPath);
  try {
    assert.equal(tableExists(db, 'PlaybackHistory'), true);
    assert.equal(tableExists(db, 'MediaGenreOverrides'), true);
    assert.equal(tableExists(db, 'MusicVideoLinks'), true);
    assert.equal(tableExists(db, 'MusicVideoLinkOverrides'), true);
    assert.equal(tableExists(db, 'MediaVideoTypeOverrides'), true);

    const columns = db.prepare('PRAGMA table_info("MediaFiles")').all() as Array<{ name: string }>;
    assert.ok(columns.some((column) => column.name === 'music_video_type'));

    const user = db.prepare("SELECT id FROM Users WHERE username = 'schema-user'").get() as { id: number };
    const media = db.prepare("SELECT id FROM MediaFiles WHERE file_name = 'tema.mp3'").get() as { id: number };
    assert.equal(Number(user.id), 1);
    assert.equal(Number(media.id), 1);
    assert.equal(
      Number(db.prepare('SELECT COUNT(*) AS total FROM Favorites WHERE user_id = ? AND target_id = ?').get(user.id, media.id)?.total),
      1,
      'existing favorites must remain intact',
    );
    assert.equal(
      Number(db.prepare('SELECT COUNT(*) AS total FROM MediaGenreAssignments WHERE media_file_id = ? AND source = \'manual\'').get(media.id)?.total),
      1,
      'manual genre assignments must remain intact',
    );
  } finally {
    closeDatabase(db);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
