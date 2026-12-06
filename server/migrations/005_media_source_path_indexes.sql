-- Indexes for efficient multi-source path de-duplication on Windows.
-- The NOCASE indexes keep duplicate checks indexed even when path casing differs.
CREATE INDEX IF NOT EXISTS idx_media_sources_folder_nocase
  ON MediaSources(folder_path COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_media_files_path_nocase
  ON MediaFiles(file_path COLLATE NOCASE);
