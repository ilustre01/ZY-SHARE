-- Keep the initial Music and Music Videos genre taxonomies identical.
-- Existing genre IDs and media assignments are preserved when the default
-- "Instrumental" genre is given the shared display name.
UPDATE MusicVideoGenres
SET name = 'Música instrumental',
    slug = 'musica-instrumental',
    sort_order = 22,
    updated_at = datetime('now')
WHERE scope = 'music'
  AND name = 'Instrumental'
  AND is_custom = 0
  AND NOT EXISTS (
    SELECT 1 FROM MusicVideoGenres existing
    WHERE existing.scope = 'music' AND existing.name = 'Música instrumental'
  );

INSERT OR IGNORE INTO MusicVideoGenres (scope, name, slug, sort_order, is_custom) VALUES
  ('video', 'Blues', 'blues', 19, 0),
  ('video', 'Música clásica', 'musica-clasica', 21, 0);

-- Align built-in display order across both scopes while leaving custom genres
-- and administrator-created artwork untouched.
UPDATE MusicVideoGenres
SET sort_order = CASE name
  WHEN 'Pop' THEN 1
  WHEN 'Rock' THEN 2
  WHEN 'Hip-Hop' THEN 3
  WHEN 'Rap' THEN 4
  WHEN 'Trap' THEN 5
  WHEN 'Reguetón' THEN 6
  WHEN 'Dembow' THEN 7
  WHEN 'Reparto' THEN 8
  WHEN 'Dancehall' THEN 9
  WHEN 'Afrobeat' THEN 10
  WHEN 'R&B' THEN 11
  WHEN 'Salsa' THEN 12
  WHEN 'Bachata' THEN 13
  WHEN 'Merengue' THEN 14
  WHEN 'Música electrónica' THEN 15
  WHEN 'Techno' THEN 16
  WHEN 'House' THEN 17
  WHEN 'Jazz' THEN 18
  WHEN 'Blues' THEN 19
  WHEN 'Reggae' THEN 20
  WHEN 'Música clásica' THEN 21
  WHEN 'Música instrumental' THEN 22
  WHEN 'Música cristiana' THEN 23
  WHEN 'Música romántica' THEN 24
  WHEN 'Música latina' THEN 25
  WHEN 'Otros' THEN 98
  WHEN 'Sin género' THEN 99
  ELSE sort_order
END
WHERE is_custom = 0 AND scope IN ('music', 'video');
