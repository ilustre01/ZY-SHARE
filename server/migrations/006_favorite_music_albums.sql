-- Per-user favorite music albums. Song/video/series favorites continue using Favorites.
CREATE TABLE IF NOT EXISTS FavoriteMusicAlbums (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  album_key TEXT NOT NULL,
  album_title TEXT NOT NULL,
  artist_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, album_key),
  FOREIGN KEY (user_id) REFERENCES Users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_favorite_music_albums_user
  ON FavoriteMusicAlbums(user_id, created_at DESC);
