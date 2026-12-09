-- Structured music and music-video taxonomy. Existing media rows and user data remain intact.
ALTER TABLE MediaFiles ADD COLUMN music_video_type TEXT NOT NULL DEFAULT '';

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

CREATE INDEX IF NOT EXISTS idx_media_genre_assignments_genre
  ON MediaGenreAssignments(genre_id, media_file_id);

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

CREATE INDEX IF NOT EXISTS idx_music_video_metadata_match
  ON MusicVideoMetadataIndex(media_kind, title_key, artist_key);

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

CREATE INDEX IF NOT EXISTS idx_user_music_playlists_owner
  ON UserMusicPlaylists(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_music_playlist_items_order
  ON UserMusicPlaylistItems(playlist_id, position, added_at);

INSERT OR IGNORE INTO MusicVideoGenres (scope, name, slug, sort_order) VALUES
  ('music','Pop','pop',1),
  ('music','Rock','rock',2),
  ('music','Hip-Hop','hip-hop',3),
  ('music','Rap','rap',4),
  ('music','Trap','trap',5),
  ('music','Reguetón','regueton',6),
  ('music','Dembow','dembow',7),
  ('music','Reparto','reparto',8),
  ('music','Dancehall','dancehall',9),
  ('music','Afrobeat','afrobeat',10),
  ('music','R&B','r-and-b',11),
  ('music','Salsa','salsa',12),
  ('music','Bachata','bachata',13),
  ('music','Merengue','merengue',14),
  ('music','Música electrónica','musica-electronica',15),
  ('music','Techno','techno',16),
  ('music','House','house',17),
  ('music','Jazz','jazz',18),
  ('music','Blues','blues',19),
  ('music','Reggae','reggae',20),
  ('music','Música clásica','musica-clasica',21),
  ('music','Instrumental','instrumental',22),
  ('music','Música cristiana','musica-cristiana',23),
  ('music','Música romántica','musica-romantica',24),
  ('music','Música latina','musica-latina',25),
  ('music','Otros','otros',98),
  ('music','Sin género','sin-genero',99),
  ('video','Reguetón','regueton',1),
  ('video','Trap','trap',2),
  ('video','Dembow','dembow',3),
  ('video','Reparto','reparto',4),
  ('video','Dancehall','dancehall',5),
  ('video','Afrobeat','afrobeat',6),
  ('video','Hip-Hop','hip-hop',7),
  ('video','Rap','rap',8),
  ('video','Pop','pop',9),
  ('video','Rock','rock',10),
  ('video','R&B','r-and-b',11),
  ('video','Salsa','salsa',12),
  ('video','Bachata','bachata',13),
  ('video','Merengue','merengue',14),
  ('video','Música electrónica','musica-electronica',15),
  ('video','House','house',16),
  ('video','Techno','techno',17),
  ('video','Reggae','reggae',18),
  ('video','Jazz','jazz',19),
  ('video','Música latina','musica-latina',20),
  ('video','Música romántica','musica-romantica',21),
  ('video','Música cristiana','musica-cristiana',22),
  ('video','Música instrumental','musica-instrumental',23),
  ('video','Otros','otros',98),
  ('video','Sin género','sin-genero',99);
