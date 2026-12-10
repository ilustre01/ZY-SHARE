-- Preserve manual music-video type decisions independently from genre overrides.
-- An empty value can be an intentional administrator choice and must not be re-inferred.
CREATE TABLE IF NOT EXISTS MediaVideoTypeOverrides (
  media_file_id INTEGER PRIMARY KEY,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (media_file_id) REFERENCES MediaFiles(id) ON DELETE CASCADE
);
