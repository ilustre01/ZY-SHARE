-- Preserve the exact tracks that belonged to a user's favorite album when it was saved.
CREATE TABLE IF NOT EXISTS FavoriteMusicAlbumTracks (
  favorite_album_id INTEGER NOT NULL,
  media_file_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (favorite_album_id, media_file_id),
  FOREIGN KEY (favorite_album_id) REFERENCES FavoriteMusicAlbums(id) ON DELETE CASCADE,
  FOREIGN KEY (media_file_id) REFERENCES MediaFiles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_favorite_album_tracks_media
  ON FavoriteMusicAlbumTracks(media_file_id);
