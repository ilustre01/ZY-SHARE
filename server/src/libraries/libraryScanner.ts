import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { getSetting } from '../database/db.ts';
import { sanitizeFolderInput } from '../security/pathGuard.ts';
import { generateThumbnailForMedia, probeMediaFile } from '../media/ffprobeService.ts';
import { parseEpisodeFilename, parseMovieFilename } from './filenameParser.ts';

const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.webm', '.avi', '.mov', '.m4v', '.ts', '.m2ts']);
const AUDIO_EXTS = new Set(['.mp3', '.flac', '.wav', '.aac', '.ogg', '.oga', '.m4a', '.m4b', '.opus', '.wma', '.aif', '.aiff', '.alac', '.ape', '.dsf', '.dff', '.amr', '.3gp', '.mka']);
const PHOTO_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp']);
const SUBTITLE_EXTS = new Set(['.vtt', '.srt']);

const MIME_MAP: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.mov': 'video/quicktime',
  '.ts': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.opus': 'audio/opus',
  '.oga': 'audio/ogg',
  '.wma': 'audio/x-ms-wma',
  '.aif': 'audio/aiff',
  '.aiff': 'audio/aiff',
  '.alac': 'audio/mp4',
  '.ape': 'audio/ape',
  '.dsf': 'audio/dsf',
  '.dff': 'audio/dff',
  '.m4b': 'audio/mp4',
  '.amr': 'audio/amr',
  '.3gp': 'audio/3gpp',
  '.mka': 'audio/x-matroska',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};

export interface ScanProgress {
  libraryId: number;
  libraryName: string;
  status: 'scanning' | 'completed' | 'error';
  scannedFiles: number;
  addedFiles: number;
  updatedFiles: number;
  missingFiles: number;
  error?: string;
}

const activeScans = new Map<number, ScanProgress>();
const probeQueue: Array<{ mediaId: number; filePath: string; mediaType: string }> = [];
let probeWorkerRunning = false;

export function getActiveScanProgress(libraryId?: number): ScanProgress[] {
  if (libraryId !== undefined) {
    const s = activeScans.get(libraryId);
    return s ? [s] : [];
  }
  return Array.from(activeScans.values());
}

export function getMimeTypeForExt(ext: string): string {
  return MIME_MAP[ext.toLowerCase()] || 'application/octet-stream';
}

export function inferMediaType(libraryCategory: string, ext: string): string | null {
  const lower = ext.toLowerCase();
  if (PHOTO_EXTS.has(lower)) return 'photo';
  if (AUDIO_EXTS.has(lower)) return 'music';
  if (VIDEO_EXTS.has(lower)) {
    const cat = libraryCategory.toLowerCase();
    if (cat === 'series' || cat === 'anime') return 'episode';
    if (cat === 'películas' || cat === 'peliculas' || cat === 'documentales') return 'movie';
    return 'video';
  }
  return null;
}

function walkDirectory(rootDir: string): string[] {
  const results: string[] = [];
  const stack: string[] = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        results.push(full);
      }
    }
  }
  return results;
}

function findSidecarSubtitles(videoPath: string, allFilesSet: Set<string>): Array<{ label: string; lang: string; path: string }> {
  const dir = path.dirname(videoPath);
  const base = path.basename(videoPath, path.extname(videoPath));
  const subs: Array<{ label: string; lang: string; path: string }> = [];

  for (const candidate of allFilesSet) {
    if (path.dirname(candidate) !== dir) continue;
    const ext = path.extname(candidate).toLowerCase();
    if (!SUBTITLE_EXTS.has(ext)) continue;
    const subBase = path.basename(candidate, ext);
    if (subBase === base || subBase.startsWith(`${base}.`)) {
      const langPart = subBase === base ? 'default' : subBase.slice(base.length + 1);
      subs.push({
        label: langPart === 'default' ? `Subtítulos (${ext.slice(1).toUpperCase()})` : `${langPart.toUpperCase()} (${ext.slice(1).toUpperCase()})`,
        lang: langPart.slice(0, 8),
        path: candidate,
      });
    }
  }
  return subs;
}

export async function scanLibrary(
  db: DatabaseSync,
  libraryId: number,
  onProgress?: (p: ScanProgress) => void
): Promise<ScanProgress> {
  const lib = db
    .prepare('SELECT id, name, category, folder_path FROM Libraries WHERE id = ?')
    .get(libraryId) as { id: number; name: string; category: string; folder_path: string } | undefined;

  if (!lib) {
    throw new Error('Biblioteca no encontrada');
  }

  const rootDir = sanitizeFolderInput(lib.folder_path);
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    const errProgress: ScanProgress = {
      libraryId: lib.id,
      libraryName: lib.name,
      status: 'error',
      scannedFiles: 0,
      addedFiles: 0,
      updatedFiles: 0,
      missingFiles: 0,
      error: `La carpeta no existe o no es accesible: ${rootDir}`,
    };
    activeScans.set(lib.id, errProgress);
    onProgress?.(errProgress);
    return errProgress;
  }

  const progress: ScanProgress = {
    libraryId: lib.id,
    libraryName: lib.name,
    status: 'scanning',
    scannedFiles: 0,
    addedFiles: 0,
    updatedFiles: 0,
    missingFiles: 0,
  };
  activeScans.set(lib.id, progress);
  onProgress?.(progress);

  const allFiles = walkDirectory(rootDir);
  const allFilesSet = new Set(allFiles);
  const seenPaths = new Set<string>();

  const existingRows = db
    .prepare('SELECT id, file_path, file_mtime_ms, size_bytes, is_missing, thumbnail_path, metadata_json, media_type FROM MediaFiles WHERE library_id = ?')
    .all(lib.id) as Array<{
    id: number;
    file_path: string;
    file_mtime_ms: number;
    size_bytes: number;
    is_missing: number;
    thumbnail_path: string;
    metadata_json: string;
    media_type: string;
  }>;
  const existingByPath = new Map(existingRows.map((r) => [r.file_path, r]));

  for (const fullPath of allFiles) {
    const ext = path.extname(fullPath).toLowerCase();
    const mediaType = inferMediaType(lib.category, ext);
    if (!mediaType) continue;

    let stat: fs.Stats;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      continue;
    }

    progress.scannedFiles += 1;
    seenPaths.add(fullPath);

    const existing = existingByPath.get(fullPath);
    const relativePath = path.relative(rootDir, fullPath);
    const fileName = path.basename(fullPath);
    const mimeType = getMimeTypeForExt(ext);
    const subtitles =
      mediaType === 'movie' || mediaType === 'episode' || mediaType === 'video'
        ? findSidecarSubtitles(fullPath, allFilesSet)
        : [];

    if (
      existing &&
      existing.file_mtime_ms === stat.mtimeMs &&
      existing.size_bytes === stat.size &&
      existing.is_missing === 0 &&
      existing.media_type === mediaType
    ) {
      // Reconcile catalog records even for unchanged files. Earlier versions
      // could leave Movies/Series rows missing after a library category change.
      syncCatalogRecord(db, lib.id, existing.id, mediaType, fileName, relativePath, ext);
      // Keep the scan incremental, but retry metadata/artwork jobs for files
      // that were first indexed while FFmpeg was unavailable.
      db.prepare('UPDATE MediaFiles SET subtitles_json = ? WHERE id = ?').run(
        JSON.stringify(subtitles),
        existing.id
      );
      const hasMetadata = existing.metadata_json && existing.metadata_json !== '{}';
      if (!existing.thumbnail_path || (mediaType === 'music' && !hasMetadata)) {
        enqueueProbe(db, existing.id, fullPath, mediaType);
      }
      continue;
    }

    if (existing) {
      if (existing.media_type !== mediaType) {
        // Remove stale type-specific catalog rows before reclassifying a file.
        if (existing.media_type === 'movie') {
          db.prepare('DELETE FROM Movies WHERE media_file_id = ?').run(existing.id);
        } else if (existing.media_type === 'episode') {
          const oldEpisode = db.prepare('SELECT series_id, season_id FROM Episodes WHERE media_file_id = ?').get(existing.id) as
            | { series_id: number; season_id: number }
            | undefined;
          db.prepare('DELETE FROM Episodes WHERE media_file_id = ?').run(existing.id);
          if (oldEpisode) {
            db.prepare('DELETE FROM Seasons WHERE id = ? AND NOT EXISTS (SELECT 1 FROM Episodes WHERE season_id = ?)').run(oldEpisode.season_id, oldEpisode.season_id);
            db.prepare('DELETE FROM Series WHERE id = ? AND NOT EXISTS (SELECT 1 FROM Episodes WHERE series_id = ?)').run(oldEpisode.series_id, oldEpisode.series_id);
          }
        }
      }
      db.prepare(
        `UPDATE MediaFiles
         SET file_name = ?, relative_path = ?, media_type = ?, extension = ?, size_bytes = ?,
             file_mtime_ms = ?, mime_type = ?, subtitles_json = ?, is_missing = 0,
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(fileName, relativePath, mediaType, ext, stat.size, stat.mtimeMs, mimeType, JSON.stringify(subtitles), existing.id);
      syncCatalogRecord(db, lib.id, existing.id, mediaType, fileName, relativePath, ext);
      progress.updatedFiles += 1;
      enqueueProbe(db, existing.id, fullPath, mediaType);
    } else {
      const insertRes = db
        .prepare(
          `INSERT INTO MediaFiles (library_id, file_path, file_name, relative_path, media_type, extension, mime_type, size_bytes, subtitles_json, file_mtime_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          lib.id,
          fullPath,
          fileName,
          relativePath,
          mediaType,
          ext,
          mimeType,
          stat.size,
          JSON.stringify(subtitles),
          stat.mtimeMs
        );
      const mediaId = Number(insertRes.lastInsertRowid);
      progress.addedFiles += 1;

      syncCatalogRecord(db, lib.id, mediaId, mediaType, fileName, relativePath, ext);
      enqueueProbe(db, mediaId, fullPath, mediaType);
    }
  }

  for (const row of existingRows) {
    if (!seenPaths.has(row.file_path) && row.is_missing === 0) {
      db.prepare("UPDATE MediaFiles SET is_missing = 1, updated_at = datetime('now') WHERE id = ?").run(row.id);
      progress.missingFiles += 1;
    }
  }

  const activeCountRow = db
    .prepare('SELECT COUNT(*) as cnt FROM MediaFiles WHERE library_id = ? AND is_missing = 0')
    .get(lib.id) as { cnt: number };

  db.prepare("UPDATE Libraries SET item_count = ?, last_scan_at = datetime('now') WHERE id = ?").run(
    activeCountRow.cnt,
    lib.id
  );

  progress.status = 'completed';
  activeScans.set(lib.id, progress);
  onProgress?.(progress);
  return progress;
}

function syncCatalogRecord(
  db: DatabaseSync,
  libraryId: number,
  mediaFileId: number,
  mediaType: string,
  fileName: string,
  relativePath: string,
  ext: string
): void {
  if (mediaType === 'movie') {
    const parsed = parseMovieFilename(fileName);
    db.prepare(
      `INSERT OR IGNORE INTO Movies (media_file_id, title, original_title, year, format)
       VALUES (?, ?, ?, ?, ?)`
    ).run(mediaFileId, parsed.title, parsed.title, parsed.year, ext.slice(1).toUpperCase());
    return;
  }

  if (mediaType === 'episode') {
    const parsed = parseEpisodeFilename(relativePath);
    const seriesTitle = parsed?.seriesTitle || path.basename(path.dirname(relativePath)) || 'Serie';
    const seasonNum = parsed?.seasonNumber ?? 1;
    const episodeNum = parsed?.episodeNumber ?? 1;
    const episodeTitle = parsed?.episodeTitle || path.basename(fileName, ext);

    db.prepare(
      `INSERT OR IGNORE INTO Series (library_id, title, year) VALUES (?, ?, ?)`
    ).run(libraryId, seriesTitle, parsed?.year ?? null);

    const seriesRow = db
      .prepare('SELECT id FROM Series WHERE library_id = ? AND title = ?')
      .get(libraryId, seriesTitle) as { id: number };

    db.prepare(
      `INSERT OR IGNORE INTO Seasons (series_id, season_number, title) VALUES (?, ?, ?)`
    ).run(seriesRow.id, seasonNum, `Temporada ${seasonNum}`);

    const seasonRow = db
      .prepare('SELECT id FROM Seasons WHERE series_id = ? AND season_number = ?')
      .get(seriesRow.id, seasonNum) as { id: number };

    db.prepare(
      `INSERT OR IGNORE INTO Episodes (series_id, season_id, media_file_id, season_number, episode_number, title)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(seriesRow.id, seasonRow.id, mediaFileId, seasonNum, episodeNum, episodeTitle);
  }
}

function enqueueProbe(db: DatabaseSync, mediaId: number, filePath: string, mediaType: string): void {
  probeQueue.push({ mediaId, filePath, mediaType });
  if (!probeWorkerRunning) {
    void processProbeQueue(db);
  }
}

async function processProbeQueue(db: DatabaseSync): Promise<void> {
  probeWorkerRunning = true;
  try {
    while (probeQueue.length > 0) {
      const job = probeQueue.shift()!;
      const agent = getSetting<string>(db, 'metadataAgent', 'local_ffprobe');
      let duration = 0;

      if (agent === 'local_ffprobe') {
        const info = await probeMediaFile(job.filePath);
        if (info) {
          duration = info.durationSec;
          const resolution =
            info.height >= 2160
              ? '4K UHD'
              : info.height >= 1080
                ? '1080p'
                : info.height >= 720
                  ? '720p'
                  : info.height > 0
                    ? `${info.height}p`
                    : '';

          db.prepare(
            `UPDATE MediaFiles
             SET duration_sec = ?, width = ?, height = ?, video_codec = ?, audio_codec = ?,
                 bitrate = ?, container = ?, metadata_json = ?, updated_at = datetime('now')
             WHERE id = ?`
          ).run(
            info.durationSec,
            info.width,
            info.height,
            info.videoCodec,
            info.audioCodec,
            info.bitrate,
            info.container,
            JSON.stringify(info.metadata),
            job.mediaId
          );

          db.prepare(
            `UPDATE Movies SET duration_sec = ?, resolution = ? WHERE media_file_id = ?`
          ).run(info.durationSec, resolution, job.mediaId);

          db.prepare(`UPDATE Episodes SET duration_sec = ? WHERE media_file_id = ?`).run(
            info.durationSec,
            job.mediaId
          );
        }
      }

      const thumbPath = await generateThumbnailForMedia(job.mediaId, job.filePath, job.mediaType, duration);
      if (thumbPath) {
        db.prepare(`UPDATE MediaFiles SET thumbnail_path = ? WHERE id = ?`).run(thumbPath, job.mediaId);
        db.prepare(`UPDATE Movies SET poster_path = CASE WHEN poster_path = '' THEN ? ELSE poster_path END WHERE media_file_id = ?`).run(thumbPath, job.mediaId);
        db.prepare(`UPDATE Episodes SET still_path = CASE WHEN still_path = '' THEN ? ELSE still_path END WHERE media_file_id = ?`).run(thumbPath, job.mediaId);
      }
    }
  } finally {
    probeWorkerRunning = false;
  }
}
