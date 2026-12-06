-- Multi-source media libraries.
-- Preserve existing library and media IDs, favourites and playback history.
CREATE TABLE IF NOT EXISTS MediaSources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  library_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  folder_path TEXT NOT NULL UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_available INTEGER NOT NULL DEFAULT 1,
  item_count INTEGER NOT NULL DEFAULT 0,
  last_scan_at TEXT,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (library_id) REFERENCES Libraries(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_media_sources_library
  ON MediaSources(library_id, is_active, is_available);

ALTER TABLE MediaFiles ADD COLUMN source_id INTEGER REFERENCES MediaSources(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_media_source ON MediaFiles(source_id, is_missing);

-- Migrate every existing single-root library into its first source.
INSERT INTO MediaSources (library_id, name, folder_path, is_active, is_available, item_count, last_scan_at)
SELECT l.id, COALESCE(NULLIF(trim(l.name), ''), 'Fuente principal'), l.folder_path, 1, 1,
       (SELECT COUNT(*) FROM MediaFiles m WHERE m.library_id = l.id AND m.is_missing = 0),
       l.last_scan_at
FROM Libraries l
WHERE NOT EXISTS (SELECT 1 FROM MediaSources s WHERE s.library_id = l.id);

-- Attach existing media rows to the source migrated from their original library root.
UPDATE MediaFiles
SET source_id = (
  SELECT s.id FROM MediaSources s
  WHERE s.library_id = MediaFiles.library_id
  ORDER BY s.id ASC
  LIMIT 1
)
WHERE source_id IS NULL;

-- Keep the library's legacy item counter consistent with all currently indexed media.
UPDATE Libraries
SET item_count = (
  SELECT COUNT(*) FROM MediaFiles m
  WHERE m.library_id = Libraries.id AND m.is_missing = 0
);
