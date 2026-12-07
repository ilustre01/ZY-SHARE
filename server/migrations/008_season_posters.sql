-- Persist artwork for each season without replacing existing episode or series metadata.
ALTER TABLE Seasons ADD COLUMN poster_path TEXT NOT NULL DEFAULT '';
