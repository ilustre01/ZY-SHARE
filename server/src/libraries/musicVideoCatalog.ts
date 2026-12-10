import type { DatabaseSync } from 'node:sqlite';
import { MUSIC_VIDEO_TYPES, normalizeMusicGenre } from '../../../shared/musicVideoGenres.ts';

export { MUSIC_VIDEO_TYPES };

const GENRE_ALIASES: Record<string, string[]> = {
  'regueton': ['reggaeton', 'reguetón', 'reggaetón', 'latin urban'],
  'hip hop': ['hiphop', 'hip hop'],
  'r and b': ['r&b', 'rnb', 'rhythm and blues'],
  'musica electronica': ['electronic', 'electronica', 'electronic music'],
  'musica clasica': ['classical', 'classical music'],
  'instrumental': ['instrumental music'],
  'musica instrumental': ['instrumental', 'instrumental music'],
  'musica cristiana': ['christian', 'christian music', 'gospel'],
  'musica romantica': ['romantic', 'romantic music'],
  'musica latina': ['latin', 'latin music'],
};

const ID3_GENRE_INDEX: Record<string, string> = {
  '0': 'Blues',
  '1': 'Rock',
  '7': 'Hip-Hop',
  '8': 'Jazz',
  '12': 'Otros',
  '13': 'Pop',
  '14': 'R&B',
  '15': 'Rap',
  '16': 'Reggae',
  '17': 'Rock',
  '18': 'Techno',
  '31': 'Música electrónica',
  '32': 'Música clásica',
  '33': 'Música instrumental',
  '35': 'House',
  '38': 'Música cristiana',
  '52': 'Música electrónica',
};

function firstTag(metadata: Record<string, string>, keys: string[]): string {
  for (const [key, rawValue] of Object.entries(metadata)) {
    if (!keys.includes(key.toLowerCase())) continue;
    const value = String(rawValue || '').trim();
    if (value) return value;
  }
  return '';
}

export function normalizeMusicMatchKey(value: string): string {
  return normalizeMusicGenre(value).replace(/\s+/g, ' ');
}

export function classifyGenreNames(rawGenreText: string, availableNames: string[]): string[] {
  if (!rawGenreText.trim()) return [];
  const tokens = rawGenreText.split(/[;,|/]+/).map((token) => {
    const normalized = normalizeMusicMatchKey(token);
    const id3Index = normalized.match(/^\(?([0-9]{1,3})\)?$/)?.[1];
    return id3Index && ID3_GENRE_INDEX[id3Index]
      ? normalizeMusicMatchKey(ID3_GENRE_INDEX[id3Index])
      : normalized;
  }).filter(Boolean);
  const found: string[] = [];
  for (const name of availableNames) {
    if (normalizeMusicMatchKey(name) === 'sin genero') continue;
    const normalized = normalizeMusicMatchKey(name);
    const aliases = GENRE_ALIASES[normalized] || [];
    const candidateKeys = [normalized, ...aliases.map(normalizeMusicMatchKey)];
    if (tokens.some((token) => candidateKeys.includes(token)) && !found.includes(name)) found.push(name);
  }
  return found;
}

export function classifyMusicGenresFromMetadata(
  metadata: Record<string, string>,
  _scope: 'music' | 'video',
  availableNames: string[],
): string[] {
  const raw = Object.entries(metadata)
    .filter(([key, value]) => /^(genre|genres|tcon|©gen)$/i.test(key) && String(value || '').trim())
    .map(([, value]) => String(value))
    .join('; ');
  return classifyGenreNames(raw, availableNames);
}

export function extractMusicVideoIdentity(metadata: Record<string, string>): {
  title: string; artist: string; album: string; year: string;
} {
  return {
    title: firstTag(metadata, ['title', 'tit1', '©nam']),
    artist: firstTag(metadata, ['artist', 'album_artist', 'albumartist', 'performer', 'author', 'tpe1', 'tpe2', '©art']),
    album: firstTag(metadata, ['album', 'talb', '©alb']),
    year: firstTag(metadata, ['date', 'year', 'tdrc', 'tyer']),
  };
}

function ensureAutomaticGenreAssignments(
  db: DatabaseSync,
  mediaId: number,
  mediaType: 'music' | 'video',
  metadata: Record<string, string>,
): void {
  const manualOverride = db.prepare('SELECT 1 FROM MediaGenreOverrides WHERE media_file_id = ?').get(mediaId);
  if (manualOverride) return;

  const rows = db.prepare(
    "SELECT id, name FROM MusicVideoGenres WHERE scope = ? AND name <> 'Sin género' ORDER BY sort_order, name"
  ).all(mediaType) as Array<{ id: number; name: string }>;
  const matched = new Set(classifyMusicGenresFromMetadata(metadata, mediaType, rows.map((row) => row.name)));
  db.prepare("DELETE FROM MediaGenreAssignments WHERE media_file_id = ? AND source = 'automatic'").run(mediaId);
  const insert = db.prepare(
    "INSERT OR IGNORE INTO MediaGenreAssignments (media_file_id, genre_id, source) VALUES (?, ?, 'automatic')"
  );
  for (const row of rows) if (matched.has(row.name)) insert.run(mediaId, row.id);
}

function inferVideoType(metadata: Record<string, string>): string {
  const raw = firstTag(metadata, ['music_video_type', 'video_type', 'content_type', 'mediatype']);
  const key = normalizeMusicMatchKey(raw);
  const aliases: Record<string, string> = {
    'official music video': 'Videoclips oficiales',
    'official video': 'Videoclips oficiales',
    'music video': 'Videoclips oficiales',
    'lyric video': 'Lyric Videos',
    'lyrics video': 'Lyric Videos',
    visualizer: 'Visualizers',
    'official audio': 'Audio oficial',
    audio: 'Audio oficial',
    'live performance': 'Presentaciones en vivo',
    live: 'Presentaciones en vivo',
    concert: 'Conciertos',
    acoustic: 'Sesiones acústicas',
    'acoustic session': 'Sesiones acústicas',
    'dance video': 'Videos de baile',
    freestyle: 'Freestyle',
    'behind the scenes': 'Detrás de cámaras',
  };
  return aliases[key] || MUSIC_VIDEO_TYPES.find((type) => normalizeMusicMatchKey(type) === key) || '';
}

export function musicVideoEligibilitySql(mediaAlias = 'm'): string {
  return `(
    EXISTS (
      SELECT 1 FROM Libraries music_video_library
      WHERE music_video_library.id = ${mediaAlias}.library_id
        AND (
          LOWER(music_video_library.category) LIKE '%music video%'
          OR LOWER(music_video_library.category) LIKE '%music videos%'
          OR LOWER(music_video_library.category) LIKE '%videoclip%'
          OR LOWER(music_video_library.category) LIKE '%video musical%'
          OR LOWER(REPLACE(REPLACE(music_video_library.category, 'Í', 'i'), 'í', 'i')) LIKE '%videos musicales%'
        )
    )
    OR COALESCE(${mediaAlias}.music_video_type, '') <> ''
    OR EXISTS (SELECT 1 FROM MediaGenreOverrides mgo WHERE mgo.media_file_id = ${mediaAlias}.id)
    OR EXISTS (SELECT 1 FROM MusicVideoLinks manual_link
               WHERE manual_link.video_media_id = ${mediaAlias}.id AND manual_link.source = 'manual')
    OR EXISTS (SELECT 1 FROM MusicVideoLinkOverrides mlo WHERE mlo.media_file_id = ${mediaAlias}.id)
  )`;
}

export function isMusicVideoEligible(
  db: DatabaseSync,
  mediaId: number,
  metadata: Record<string, string> = {},
): boolean {
  const row = db.prepare(
    `SELECT m.music_video_type, l.category
     FROM MediaFiles m LEFT JOIN Libraries l ON l.id = m.library_id
     WHERE m.id = ? AND m.media_type = 'video'`
  ).get(mediaId) as { music_video_type?: string; category?: string } | undefined;
  if (!row) return false;
  if (String(row.music_video_type || '').trim()) return true;
  const category = normalizeMusicMatchKey(String(row.category || ''));
  if ([
    'music video', 'music videos', 'videoclip', 'video clip',
    'video musical', 'videos musicales',
  ].some((term) => category.includes(term))) return true;
  if (db.prepare('SELECT 1 FROM MediaGenreOverrides WHERE media_file_id = ?').get(mediaId)) return true;
  if (db.prepare("SELECT 1 FROM MusicVideoLinks WHERE video_media_id = ? AND source = 'manual'").get(mediaId)) return true;
  if (db.prepare('SELECT 1 FROM MusicVideoLinkOverrides WHERE media_file_id = ?').get(mediaId)) return true;
  return Boolean(inferVideoType(metadata));
}

function updateMusicVideoIdentityIndex(
  db: DatabaseSync,
  mediaId: number,
  mediaType: 'music' | 'video',
  metadata: Record<string, string>,
): void {
  const identity = extractMusicVideoIdentity(metadata);
  const titleKey = normalizeMusicMatchKey(identity.title);
  const artistKey = normalizeMusicMatchKey(identity.artist);
  if (!titleKey || !artistKey) {
    db.prepare('DELETE FROM MusicVideoMetadataIndex WHERE media_file_id = ?').run(mediaId);
    db.prepare("DELETE FROM MusicVideoLinks WHERE source = 'automatic' AND (song_media_id = ? OR video_media_id = ?)").run(mediaId, mediaId);
    return;
  }

  db.prepare(
    'INSERT INTO MusicVideoMetadataIndex (media_file_id, media_kind, title, artist, title_key, artist_key, album, year, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime(\'now\')) ON CONFLICT(media_file_id) DO UPDATE SET media_kind = excluded.media_kind, title = excluded.title, artist = excluded.artist, title_key = excluded.title_key, artist_key = excluded.artist_key, album = excluded.album, year = excluded.year, updated_at = datetime(\'now\')'
  ).run(mediaId, mediaType, identity.title, identity.artist, titleKey, artistKey, identity.album, identity.year);

  const otherKind = mediaType === 'music' ? 'video' : 'music';
  const selectIdentityMatches = (kind: 'music' | 'video') => kind === 'video'
    ? db.prepare(
      `SELECT idx.media_file_id
       FROM MusicVideoMetadataIndex idx
       JOIN MediaFiles candidate ON candidate.id = idx.media_file_id
       WHERE idx.media_kind = ? AND idx.title_key = ? AND idx.artist_key = ?
         AND ${musicVideoEligibilitySql('candidate')}`
    ).all(kind, titleKey, artistKey) as Array<{ media_file_id: number }>
    : db.prepare(
      'SELECT media_file_id FROM MusicVideoMetadataIndex WHERE media_kind = ? AND title_key = ? AND artist_key = ?'
    ).all(kind, titleKey, artistKey) as Array<{ media_file_id: number }>;
  const matches = selectIdentityMatches(otherKind);
  const ownMatches = selectIdentityMatches(mediaType);

  const candidateIds = [...new Set([mediaId, ...matches.map((row) => Number(row.media_file_id)), ...ownMatches.map((row) => Number(row.media_file_id))])];
  const manualLinkOverride = db.prepare(
    'SELECT media_file_id FROM MusicVideoLinkOverrides WHERE media_file_id IN (' + candidateIds.map(() => '?').join(',') + ') LIMIT 1'
  ).get(...candidateIds);
  if (manualLinkOverride) return;

  if (matches.length !== 1 || ownMatches.length !== 1) {
    if (mediaType === 'music') {
      db.prepare("DELETE FROM MusicVideoLinks WHERE source = 'automatic' AND song_media_id = ?").run(mediaId);
      if (matches.length === 1) {
        db.prepare("DELETE FROM MusicVideoLinks WHERE source = 'automatic' AND video_media_id = ?")
          .run(Number(matches[0].media_file_id));
      }
    } else {
      db.prepare("DELETE FROM MusicVideoLinks WHERE source = 'automatic' AND video_media_id = ?").run(mediaId);
      if (matches.length === 1) {
        db.prepare("DELETE FROM MusicVideoLinks WHERE source = 'automatic' AND song_media_id = ?")
          .run(Number(matches[0].media_file_id));
      }
    }
    return;
  }

  const counterpartId = Number(matches[0].media_file_id);
  const songId = mediaType === 'music' ? mediaId : counterpartId;
  const videoId = mediaType === 'video' ? mediaId : counterpartId;
  const conflict = db.prepare(
    'SELECT song_media_id, video_media_id, source FROM MusicVideoLinks WHERE song_media_id = ? OR video_media_id = ?'
  ).get(songId, videoId) as { song_media_id: number; video_media_id: number; source: string } | undefined;
  if (conflict?.source === 'manual') return;
  if (conflict && Number(conflict.song_media_id) === songId && Number(conflict.video_media_id) === videoId) return;
  if (conflict) {
    db.prepare("DELETE FROM MusicVideoLinks WHERE source = 'automatic' AND song_media_id = ?").run(conflict.song_media_id);
  }
  db.prepare(
    "INSERT OR IGNORE INTO MusicVideoLinks (song_media_id, video_media_id, source) VALUES (?, ?, 'automatic')"
  ).run(songId, videoId);
}

export function syncMusicVideoMetadata(
  db: DatabaseSync,
  mediaId: number,
  mediaType: string,
  metadata: Record<string, string>,
): void {
  if (mediaType !== 'music' && mediaType !== 'video') return;

  if (mediaType === 'video') {
    const typeWasManuallySet = db.prepare('SELECT 1 FROM MediaVideoTypeOverrides WHERE media_file_id = ?').get(mediaId);
    const current = db.prepare('SELECT music_video_type FROM MediaFiles WHERE id = ?').get(mediaId) as
      | { music_video_type?: string } | undefined;
    const detectedType = inferVideoType(metadata);
    if (!typeWasManuallySet && !String(current?.music_video_type || '').trim() && detectedType) {
      db.prepare("UPDATE MediaFiles SET music_video_type = ? WHERE id = ? AND (music_video_type IS NULL OR music_video_type = '')")
        .run(detectedType, mediaId);
    }

    // Generic/personal/tutorial videos remain indexed as media but not as music videos.
    if (!isMusicVideoEligible(db, mediaId, metadata)) {
      db.prepare("DELETE FROM MediaGenreAssignments WHERE media_file_id = ? AND source = 'automatic'").run(mediaId);
      db.prepare('DELETE FROM MusicVideoMetadataIndex WHERE media_file_id = ?').run(mediaId);
      db.prepare("DELETE FROM MusicVideoLinks WHERE source = 'automatic' AND (song_media_id = ? OR video_media_id = ?)").run(mediaId, mediaId);
      return;
    }
  }

  ensureAutomaticGenreAssignments(db, mediaId, mediaType, metadata);
  updateMusicVideoIdentityIndex(db, mediaId, mediaType, metadata);
}

export function setManualMediaGenres(
  db: DatabaseSync,
  mediaId: number,
  scope: 'music' | 'video',
  genreIds: number[],
): void {
  db.prepare("INSERT INTO MediaGenreOverrides (media_file_id, updated_at) VALUES (?, datetime('now')) ON CONFLICT(media_file_id) DO UPDATE SET updated_at = datetime('now')")
    .run(mediaId);
  db.prepare('DELETE FROM MediaGenreAssignments WHERE media_file_id = ?').run(mediaId);
  const insert = db.prepare(
    "INSERT INTO MediaGenreAssignments (media_file_id, genre_id, source) VALUES (?, ?, 'manual')"
  );
  for (const genreId of [...new Set(genreIds)]) {
    const genre = db.prepare('SELECT id FROM MusicVideoGenres WHERE id = ? AND scope = ? AND name <> ?')
      .get(genreId, scope, 'Sin género');
    if (genre) insert.run(mediaId, genreId);
  }
}

export function makeGenreSlug(value: string): string {
  return normalizeMusicMatchKey(value).replace(/\s+/g, '-');
}
