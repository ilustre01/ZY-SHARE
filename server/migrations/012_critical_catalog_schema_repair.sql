-- Idempotent recovery for installations whose migration ledger and physical schema
-- became inconsistent. These CREATE statements never replace or delete existing data.
CREATE TABLE IF NOT EXISTS PlaybackHistory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  media_file_id INTEGER,
  channel_id INTEGER,
  position_sec REAL NOT NULL DEFAULT 0,
  duration_sec REAL NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  last_played_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES Users(id) ON DELETE CASCADE,
  FOREIGN KEY (media_file_id) REFERENCES MediaFiles(id) ON DELETE CASCADE,
  FOREIGN KEY (channel_id) REFERENCES TVChannels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS MusicVideoGenres (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL CHECK (scope IN ('music', 'video')),
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  image_path TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 100,
  is_custom INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(scope, slug),
  UNIQUE(scope, name COLLATE NOCASE)
);

CREATE TABLE IF NOT EXISTS MediaGenreAssignments (
  media_file_id INTEGER NOT NULL,
  genre_id INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'automatic' CHECK (source IN ('automatic', 'manual')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(media_file_id, genre_id),
  FOREIGN KEY (media_file_id) REFERENCES MediaFiles(id) ON DELETE CASCADE,
  FOREIGN KEY (genre_id) REFERENCES MusicVideoGenres(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS MediaGenreOverrides (
  media_file_id INTEGER PRIMARY KEY,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (media_file_id) REFERENCES MediaFiles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS MusicVideoMetadataIndex (
  media_file_id INTEGER PRIMARY KEY,
  media_kind TEXT NOT NULL CHECK (media_kind IN ('music', 'video')),
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  title_key TEXT NOT NULL,
  artist_key TEXT NOT NULL,
  album TEXT NOT NULL DEFAULT '',
  year TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (media_file_id) REFERENCES MediaFiles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS MusicVideoLinks (
  song_media_id INTEGER PRIMARY KEY,
  video_media_id INTEGER NOT NULL UNIQUE,
  source TEXT NOT NULL DEFAULT 'automatic' CHECK (source IN ('automatic', 'manual')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (song_media_id) REFERENCES MediaFiles(id) ON DELETE CASCADE,
  FOREIGN KEY (video_media_id) REFERENCES MediaFiles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS MusicVideoLinkOverrides (
  media_file_id INTEGER PRIMARY KEY,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (media_file_id) REFERENCES MediaFiles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS MediaVideoTypeOverrides (
  media_file_id INTEGER PRIMARY KEY,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (media_file_id) REFERENCES MediaFiles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS UserMusicPlaylists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, name COLLATE NOCASE),
  FOREIGN KEY (user_id) REFERENCES Users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS UserMusicPlaylistItems (
  playlist_id INTEGER NOT NULL,
  media_file_id INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  added_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(playlist_id, media_file_id),
  FOREIGN KEY (playlist_id) REFERENCES UserMusicPlaylists(id) ON DELETE CASCADE,
  FOREIGN KEY (media_file_id) REFERENCES MediaFiles(id) ON DELETE CASCADE
);

-- Re-seed only missing built-in rows. Existing custom genres, IDs, artwork and
-- media assignments are not overwritten.
INSERT OR IGNORE INTO MusicVideoGenres (scope, name, slug, sort_order, is_custom) VALUES
  ('music','Pop','pop',1,0),
  ('music','Rock','rock',2,0),
  ('music','Hip-Hop','hip-hop',3,0),
  ('music','Rap','rap',4,0),
  ('music','Trap','trap',5,0),
  ('music','Reguetón','regueton',6,0),
  ('music','Dembow','dembow',7,0),
  ('music','Reparto','reparto',8,0),
  ('music','Dancehall','dancehall',9,0),
  ('music','Afrobeat','afrobeat',10,0),
  ('music','R&B','r-and-b',11,0),
  ('music','Salsa','salsa',12,0),
  ('music','Bachata','bachata',13,0),
  ('music','Merengue','merengue',14,0),
  ('music','Música electrónica','musica-electronica',15,0),
  ('music','Techno','techno',16,0),
  ('music','House','house',17,0),
  ('music','Jazz','jazz',18,0),
  ('music','Blues','blues',19,0),
  ('music','Reggae','reggae',20,0),
  ('music','Música clásica','musica-clasica',21,0),
  ('music','Música instrumental','musica-instrumental',22,0),
  ('music','Música cristiana','musica-cristiana',23,0),
  ('music','Música romántica','musica-romantica',24,0),
  ('music','Música latina','musica-latina',25,0),
  ('music','Otros','otros',98,0),
  ('music','Sin género','sin-genero',99,0),
  ('video','Pop','pop',1,0),
  ('video','Rock','rock',2,0),
  ('video','Hip-Hop','hip-hop',3,0),
  ('video','Rap','rap',4,0),
  ('video','Trap','trap',5,0),
  ('video','Reguetón','regueton',6,0),
  ('video','Dembow','dembow',7,0),
  ('video','Reparto','reparto',8,0),
  ('video','Dancehall','dancehall',9,0),
  ('video','Afrobeat','afrobeat',10,0),
  ('video','R&B','r-and-b',11,0),
  ('video','Salsa','salsa',12,0),
  ('video','Bachata','bachata',13,0),
  ('video','Merengue','merengue',14,0),
  ('video','Música electrónica','musica-electronica',15,0),
  ('video','Techno','techno',16,0),
  ('video','House','house',17,0),
  ('video','Jazz','jazz',18,0),
  ('video','Blues','blues',19,0),
  ('video','Reggae','reggae',20,0),
  ('video','Música clásica','musica-clasica',21,0),
  ('video','Música instrumental','musica-instrumental',22,0),
  ('video','Música cristiana','musica-cristiana',23,0),
  ('video','Música romántica','musica-romantica',24,0),
  ('video','Música latina','musica-latina',25,0),
  ('video','Otros','otros',98,0),
  ('video','Sin género','sin-genero',99,0);
