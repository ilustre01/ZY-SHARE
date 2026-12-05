-- Public libraries are shared with all standard users; private libraries
-- are granted explicitly by the administrator. Recent-content visibility can
-- be switched on/off per library without hiding the library itself.
ALTER TABLE Libraries ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0;
ALTER TABLE Libraries ADD COLUMN show_recent INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_libraries_visibility ON Libraries(is_private, show_recent);

CREATE TABLE IF NOT EXISTS Announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (created_by) REFERENCES Users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_announcements_active_created
  ON Announcements(is_active, created_at DESC);
