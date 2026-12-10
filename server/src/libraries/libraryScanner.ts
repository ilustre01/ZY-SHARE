import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { getSetting, getThumbnailsDir } from '../database/db.ts';
import { sanitizeFolderInput } from '../security/pathGuard.ts';
import {
  findMovieArtworkForFile,
  findSidecarArtwork,
  generatePosterFromImage,
  generateThumbnailForMedia,
  probeMediaFile,
} from '../media/ffprobeService.ts';
import { parseEpisodeFilename, parseMovieFilename } from './filenameParser.ts';
import { inferMovieGenres } from './genreClassifier.ts';
import { inferSeriesGenres } from './seriesGenreClassifier.ts';
import { syncMusicVideoMetadata } from './musicVideoCatalog.ts';
import { normalizeSubtitleLanguageCode } from '../../../shared/subtitleLanguages.ts';
import { LIBRARY_CATEGORIES } from '../../../shared/libraryCategories.ts';

const VIDEO_EXTS = new Set([
  '.mp4', '.mkv', '.webm', '.avi', '.mov', '.m4v', '.ts', '.m2ts', '.mts',
  '.mpg', '.mpeg', '.mpe', '.mpv', '.m2v', '.wmv', '.flv', '.f4v', '.vob',
  '.ogv', '.3gp', '.3g2', '.asf', '.divx', '.mxf', '.m2t',
]);
const AUDIO_EXTS = new Set([
  '.mp3', '.flac', '.wav', '.aac', '.ogg', '.oga', '.m4a', '.m4b', '.opus',
  '.wma', '.aif', '.aiff', '.alac', '.ape', '.dsf', '.dff', '.amr', '.mka',
  '.mp2', '.ac3', '.eac3', '.dts', '.m4p', '.wv', '.tta', '.tak', '.caf',
]);
const PHOTO_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp']);
const SUBTITLE_EXTS = new Set(['.vtt', '.srt', '.ass', '.ssa']);

const MIME_MAP: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm',
  '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.mov': 'video/quicktime',
  '.ts': 'video/mp2t', '.m2ts': 'video/mp2t', '.mts': 'video/mp2t',
  '.mpg': 'video/mpeg', '.mpeg': 'video/mpeg', '.mpe': 'video/mpeg',
  '.mpv': 'video/mpeg', '.m2v': 'video/mpeg', '.wmv': 'video/x-ms-wmv',
  '.flv': 'video/x-flv', '.f4v': 'video/mp4', '.vob': 'video/dvd',
  '.ogv': 'video/ogg', '.3gp': 'video/3gpp', '.3g2': 'video/3gpp2',
  '.asf': 'video/x-ms-asf', '.divx': 'video/divx', '.mxf': 'application/mxf',
  '.m2t': 'video/mp2t', '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac', '.wav': 'audio/wav', '.aac': 'audio/aac',
  '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.opus': 'audio/opus',
  '.oga': 'audio/ogg', '.wma': 'audio/x-ms-wma', '.aif': 'audio/aiff',
  '.aiff': 'audio/aiff', '.alac': 'audio/mp4', '.ape': 'audio/ape',
  '.dsf': 'audio/dsf', '.dff': 'audio/dff', '.m4b': 'audio/mp4',
  '.amr': 'audio/amr', '.mka': 'audio/x-matroska', '.mp2': 'audio/mpeg',
  '.ac3': 'audio/ac3', '.eac3': 'audio/eac3', '.dts': 'audio/vnd.dts',
  '.m4p': 'audio/mp4', '.wv': 'audio/wavpack', '.tta': 'audio/x-tta',
  '.tak': 'audio/x-tak', '.caf': 'audio/x-caf',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp',
};

export interface ScanProgress {
  libraryId: number;
  libraryName: string;
  sourceId?: number;
  sourceName?: string;
  status: 'scanning' | 'completed' | 'partial' | 'error';
  scannedFiles: number;
  addedFiles: number;
  updatedFiles: number;
  missingFiles: number;
  foldersFound?: number;
  foldersScanned?: number;
  filesDiscovered?: number;
  processedFiles?: number;
  pendingFiles?: number;
  metadataPendingFiles?: number;
  errorFiles?: number;
  skippedFiles?: number;
  progressPercent?: number | null;
  error?: string;
}

interface LibraryRow { id: number; name: string; category: string; folder_path: string; }
interface SourceRow { id: number; library_id: number; name: string; folder_path: string; is_active: number; }

const activeScans = new Map<number, ScanProgress>();
const scanningLibraries = new Set<number>();
const probeQueue: Array<{ mediaId: number; filePath: string; mediaType: string }> = [];
const activeProbeMediaIds = new Set<number>();
const failedProbeMediaIds = new Set<number>();
let probeWorkerRunning = false;

export function getActiveScanProgress(libraryId?: number): ScanProgress[] {
  if (libraryId !== undefined) {
    const scan = activeScans.get(libraryId);
    return scan ? [scan] : [];
  }
  return Array.from(activeScans.values());
}

export function normalizeMediaRoot(input: string): string {
  // Preserve the original Windows casing so migrated MediaFiles.file_path values
  // still match their source root. Case-insensitive comparisons are used for identity.
  return path.resolve(sanitizeFolderInput(input));
}

function normalizePathKey(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function getMimeTypeForExt(ext: string): string {
  return MIME_MAP[ext.toLowerCase()] || 'application/octet-stream';
}

function normalizeLibraryCategoryKey(value: string): string {
  return value.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').trim().toLocaleLowerCase();
}

export function inferMediaType(libraryCategory: string, ext: string): string | null {
  const lower = ext.toLowerCase();
  const categoryKey = normalizeLibraryCategoryKey(libraryCategory);
  const canonicalCategory = LIBRARY_CATEGORIES.find(
    (category) => normalizeLibraryCategoryKey(category) === categoryKey
  );

  if (PHOTO_EXTS.has(lower)) {
    // Artwork files inside the four current library types are sidecar assets,
    // not independent catalogue entries. Existing photo libraries remain
    // readable through this compatibility path; no new photo libraries can
    // be created by the administration API.
    if (categoryKey.includes('fotograf') || categoryKey.includes('foto') ||
        categoryKey.includes('photo') || categoryKey.includes('image')) return 'photo';
    return null;
  }

  if (AUDIO_EXTS.has(lower)) return 'music';

  if (VIDEO_EXTS.has(lower)) {
    // Canonical categories are shared by the UI and API. Keep the retired
    // labels as read-only compatibility values so their existing sources
    // continue to scan until an administrator manually reclassifies them.
    if (canonicalCategory === 'Series' || categoryKey === 'anime') return 'episode';
    if (canonicalCategory === 'Películas' || categoryKey === 'documentales') return 'movie';
    return 'video';
  }
  return null;
}

export interface DirectoryWalkResult {
  files: string[];
  foldersFound: number;
  foldersScanned: number;
  errors: string[];
}

/**
 * Iterative asynchronous directory traversal. A failed subdirectory is recorded
 * instead of silently disappearing; callers can then avoid unsafe missing-file
 * reconciliation for an incomplete walk.
 */
export async function walkDirectory(
  rootDir: string,
  onProgress?: (progress: Pick<DirectoryWalkResult, 'foldersFound' | 'foldersScanned'>) => void,
): Promise<DirectoryWalkResult> {
  const files: string[] = [];
  const errors: string[] = [];
  const stack = [rootDir];
  let foldersFound = 1;
  let foldersScanned = 0;

  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true });
      foldersScanned += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(current + ': ' + message);
      onProgress?.({ foldersFound, foldersScanned });
      continue;
    }

    for (const entry of entries) {
      // Ignore hidden/system folders consistently with earlier releases.
      if (entry.name.startsWith('.')) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        foldersFound += 1;
        stack.push(full);
      } else if (entry.isFile()) {
        files.push(full);
      }
    }

    if (foldersScanned % 20 === 0) onProgress?.({ foldersFound, foldersScanned });
  }

  onProgress?.({ foldersFound, foldersScanned });
  return { files, foldersFound, foldersScanned, errors };
}
const SUBTITLE_LANGUAGE_NAMES: Record<string, string> = {
  es: 'Español', en: 'English', fr: 'Français', de: 'Deutsch',
  it: 'Italiano', pt: 'Português', nl: 'Nederlands', ru: 'Русский',
  ja: '日本語', zh: '中文', ko: '한국어', ar: 'العربية',
};

export function findSidecarSubtitles(
  videoPath: string,
  filesByDirectory: Map<string, string[]>,
): Array<{ label: string; lang: string; path: string }> {
  const dir = path.dirname(videoPath);
  const base = path.basename(videoPath, path.extname(videoPath)).toLocaleLowerCase();
  const subs: Array<{ label: string; lang: string; path: string }> = [];
  for (const candidate of filesByDirectory.get(dir) || []) {
    const ext = path.extname(candidate).toLowerCase();
    if (!SUBTITLE_EXTS.has(ext)) continue;
    const subBase = path.basename(candidate, ext).toLocaleLowerCase();
    // Only associate exact video stems or exact stems followed by dot-delimited
    // language/flags (movie.es.srt, episode.eng.forced.ass). This avoids
    // accidental matches such as "Movie 2.srt" for "Movie".
    if (subBase !== base && !subBase.startsWith(base + '.')) continue;

    const suffix = subBase === base ? [] : subBase.slice(base.length + 1).split('.').filter(Boolean);
    const rawLanguage = suffix[0] || '';
    const lang = normalizeSubtitleLanguageCode(rawLanguage);
    const languageLabel = lang ? (SUBTITLE_LANGUAGE_NAMES[lang] || lang.toUpperCase()) : 'Subtítulos';
    const extraFlags = suffix.slice(1).join(' ').toUpperCase();
    const format = ext.slice(1).toUpperCase();
    const label = [
      languageLabel,
      lang ? '(' + lang.toUpperCase() + ')' : '',
      extraFlags,
      '(' + format + ')',
    ].filter(Boolean).join(' ');
    subs.push({ label, lang, path: candidate });
  }
  return subs;
}

export interface LibraryScanOptions {
  /** Disable optional FFmpeg metadata/thumbnail jobs while keeping media indexing intact. */
  queueMetadata?: boolean;
}

export async function scanLibrary(
  db: DatabaseSync,
  libraryId: number,
  onProgress?: (p: ScanProgress) => void,
  options: LibraryScanOptions = {},
): Promise<ScanProgress> {
  const lib = db.prepare('SELECT id, name, category, folder_path FROM Libraries WHERE id = ?').get(libraryId) as LibraryRow | undefined;
  if (!lib) throw new Error('Biblioteca no encontrada');
  if (scanningLibraries.has(libraryId)) throw new Error('Ya hay un escaneo en curso para esta biblioteca');

  let sources = db.prepare('SELECT id, library_id, name, folder_path, is_active FROM MediaSources WHERE library_id = ? AND is_active = 1 ORDER BY id').all(libraryId) as unknown as SourceRow[];
  const registeredSourceCount = (db.prepare('SELECT COUNT(*) as cnt FROM MediaSources WHERE library_id = ?').get(libraryId) as { cnt: number }).cnt;
  if (registeredSourceCount > 0 && sources.length === 0) {
    const emptyResult: ScanProgress = { libraryId, libraryName: lib.name, status: 'error', scannedFiles: 0, addedFiles: 0, updatedFiles: 0, missingFiles: 0, foldersFound: 0, foldersScanned: 0, filesDiscovered: 0, processedFiles: 0, pendingFiles: 0, errorFiles: 1, skippedFiles: 0, progressPercent: null, error: 'La biblioteca no tiene fuentes activas.' };
    updateLibraryItemCount(db, libraryId);
    activeScans.set(libraryId, emptyResult);
    onProgress?.({ ...emptyResult });
    return emptyResult;
  }
  if (sources.length === 0) {
    const legacyPath = normalizeMediaRoot(lib.folder_path);
    const sourceName = path.basename(legacyPath) || lib.name;
    const result = db.prepare('INSERT INTO MediaSources (library_id, name, folder_path) VALUES (?, ?, ?)').run(libraryId, sourceName, legacyPath);
    const sourceId = Number(result.lastInsertRowid);
    db.prepare('UPDATE MediaFiles SET source_id = ? WHERE library_id = ? AND source_id IS NULL').run(sourceId, libraryId);
    sources = [{ id: sourceId, library_id: libraryId, name: sourceName, folder_path: legacyPath, is_active: 1 }];
  }

  scanningLibraries.add(libraryId);
  const aggregate: ScanProgress = { libraryId, libraryName: lib.name, status: 'scanning', scannedFiles: 0, addedFiles: 0, updatedFiles: 0, missingFiles: 0, foldersFound: 0, foldersScanned: 0, filesDiscovered: 0, processedFiles: 0, pendingFiles: 0, metadataPendingFiles: 0, errorFiles: 0, skippedFiles: 0, progressPercent: null };
  activeScans.set(libraryId, aggregate);
  onProgress?.({ ...aggregate });
  const errors: string[] = [];
  let failedSources = 0;
  let partialSources = 0;
  let unknownSourceTotals = false;
  try {
    for (const source of sources) {
      const result = await scanSourceInternal(db, lib, source, (p) => {
        activeScans.set(libraryId, { ...p, libraryName: lib.name });
        onProgress?.({ ...p, libraryName: lib.name });
      }, options);
      aggregate.scannedFiles += result.scannedFiles;
      aggregate.addedFiles += result.addedFiles;
      aggregate.updatedFiles += result.updatedFiles;
      aggregate.missingFiles += result.missingFiles;
      aggregate.foldersFound = (aggregate.foldersFound || 0) + (result.foldersFound || 0);
      aggregate.foldersScanned = (aggregate.foldersScanned || 0) + (result.foldersScanned || 0);
      aggregate.filesDiscovered = (aggregate.filesDiscovered || 0) + (result.filesDiscovered || 0);
      aggregate.processedFiles = (aggregate.processedFiles || 0) + (result.processedFiles || 0);
      aggregate.pendingFiles = (aggregate.pendingFiles || 0) + (result.pendingFiles || 0);
      aggregate.metadataPendingFiles = (aggregate.metadataPendingFiles || 0) + (result.metadataPendingFiles || 0);
      aggregate.errorFiles = (aggregate.errorFiles || 0) + (result.errorFiles || 0);
      aggregate.skippedFiles = (aggregate.skippedFiles || 0) + (result.skippedFiles || 0);
      if (result.progressPercent === null) unknownSourceTotals = true;
      if (result.status === 'error') failedSources += 1;
      if (result.status === 'partial') partialSources += 1;
      if (result.status === 'error' || result.status === 'partial') {
        errors.push(source.name + ': ' + (result.error || 'Escaneo parcial'));
      }
    }
    updateLibraryItemCount(db, libraryId);
    aggregate.status = failedSources === sources.length ? 'error' : (failedSources + partialSources > 0 ? 'partial' : 'completed');
    aggregate.progressPercent = aggregate.pendingFiles || unknownSourceTotals ? null : 100;
    if (errors.length) aggregate.error = errors.join(' · ');
    activeScans.set(libraryId, { ...aggregate });
    onProgress?.({ ...aggregate });
    return { ...aggregate };
  } finally {
    scanningLibraries.delete(libraryId);
  }
}

export async function scanLibrarySource(db: DatabaseSync, libraryId: number, sourceId: number, onProgress?: (p: ScanProgress) => void): Promise<ScanProgress> {
  const lib = db.prepare('SELECT id, name, category, folder_path FROM Libraries WHERE id = ?').get(libraryId) as LibraryRow | undefined;
  if (!lib) throw new Error('Biblioteca no encontrada');
  if (scanningLibraries.has(libraryId)) throw new Error('Ya hay un escaneo en curso para esta biblioteca');
  const source = db.prepare('SELECT id, library_id, name, folder_path, is_active FROM MediaSources WHERE id = ? AND library_id = ?').get(sourceId, libraryId) as SourceRow | undefined;
  if (!source || source.is_active !== 1) throw new Error('Fuente multimedia no encontrada o desactivada');
  scanningLibraries.add(libraryId);
  const initial: ScanProgress = { libraryId, libraryName: lib.name, sourceId, sourceName: source.name, status: 'scanning', scannedFiles: 0, addedFiles: 0, updatedFiles: 0, missingFiles: 0 };
  activeScans.set(libraryId, initial);
  onProgress?.({ ...initial });
  try {
    const result = await scanSourceInternal(db, lib, source, (progress) => {
      activeScans.set(libraryId, { ...progress });
      onProgress?.({ ...progress });
    });
    updateLibraryItemCount(db, libraryId);
    activeScans.set(libraryId, { ...result });
    return result;
  } finally {
    scanningLibraries.delete(libraryId);
  }
}

async function scanSourceInternal(
  db: DatabaseSync,
  lib: LibraryRow,
  source: SourceRow,
  onProgress?: (p: ScanProgress) => void,
  options: LibraryScanOptions = {},
): Promise<ScanProgress> {
  const rootDir = normalizeMediaRoot(source.folder_path);
  const progress: ScanProgress = {
    libraryId: lib.id, libraryName: lib.name, sourceId: source.id, sourceName: source.name,
    status: 'scanning', scannedFiles: 0, addedFiles: 0, updatedFiles: 0, missingFiles: 0,
    foldersFound: 0, foldersScanned: 0, filesDiscovered: 0, processedFiles: 0,
    pendingFiles: 0, metadataPendingFiles: 0, errorFiles: 0, skippedFiles: 0, progressPercent: null,
  };
  let rootAvailable = false;
  try { rootAvailable = fs.existsSync(rootDir) && fs.statSync(rootDir).isDirectory(); } catch { rootAvailable = false; }
  if (!rootAvailable) {
    const message = 'La fuente no está disponible: ' + rootDir;
    db.prepare("UPDATE MediaSources SET is_available = 0, last_error = ?, updated_at = datetime('now') WHERE id = ?").run(message, source.id);
    progress.status = 'error';
    progress.errorFiles = 1;
    progress.progressPercent = null;
    progress.error = message;
    onProgress?.({ ...progress });
    return progress;
  }

  const walkResult = await walkDirectory(rootDir, (walkProgress) => {
    progress.foldersFound = walkProgress.foldersFound;
    progress.foldersScanned = walkProgress.foldersScanned;
    onProgress?.({ ...progress });
  });
  const allFiles = walkResult.files;
  const subtitleFilesByDirectory = new Map<string, string[]>();
  for (const file of allFiles) {
    const extension = path.extname(file).toLowerCase();
    if (!SUBTITLE_EXTS.has(extension)) continue;
    const directory = path.dirname(file);
    const group = subtitleFilesByDirectory.get(directory);
    if (group) group.push(file);
    else subtitleFilesByDirectory.set(directory, [file]);
  }
  const mediaCandidates = allFiles.flatMap((filePath) => {
    const extension = path.extname(filePath).toLowerCase();
    const mediaType = inferMediaType(lib.category, extension);
    return mediaType ? [{ filePath, ext: extension, mediaType }] : [];
  });
  progress.foldersFound = walkResult.foldersFound;
  progress.foldersScanned = walkResult.foldersScanned;
  progress.filesDiscovered = mediaCandidates.length;
  progress.pendingFiles = mediaCandidates.length;
  progress.errorFiles = walkResult.errors.length;
  progress.progressPercent = mediaCandidates.length === 0 ? (walkResult.errors.length ? null : 100) : 0;
  const errors = walkResult.errors.slice(0, 20);
  onProgress?.({ ...progress });

  const existingRows = db.prepare(
    'SELECT id, file_path, relative_path, file_mtime_ms, size_bytes, is_missing, thumbnail_path, metadata_json, media_type FROM MediaFiles WHERE source_id = ?'
  ).all(source.id) as Array<{
    id: number; file_path: string; relative_path: string; file_mtime_ms: number; size_bytes: number;
    is_missing: number; thumbnail_path: string; metadata_json: string; media_type: string;
  }>;
  const existingByPath = new Map(existingRows.map((r) => [normalizePathKey(r.file_path), r]));
  const seenIds = new Set<number>();
  const probeMediaIds = new Set<number>();

  for (const candidate of mediaCandidates) {
    const fullPath = candidate.filePath;
    const ext = candidate.ext;
    const mediaType = candidate.mediaType;
    let seenIdForCurrentFile: number | undefined;
    try {
    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(fullPath);
    } catch (error) {
      const previous = existingByPath.get(normalizePathKey(fullPath));
      if (previous) seenIds.add(previous.id);
      progress.errorFiles = (progress.errorFiles || 0) + 1;
      errors.push(fullPath + ': ' + (error instanceof Error ? error.message : String(error)));
      continue;
    }

    db.exec('SAVEPOINT zy_scan_file');
    progress.scannedFiles += 1;
    const relativePath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
    const fileName = path.basename(fullPath);
    const mimeType = getMimeTypeForExt(ext);
    const subtitles = (mediaType === 'movie' || mediaType === 'episode' || mediaType === 'video')
      ? findSidecarSubtitles(fullPath, subtitleFilesByDirectory) : [];

    let existing = existingByPath.get(normalizePathKey(fullPath));
    if (!existing) {
      const globalMatchSql = process.platform === 'win32'
        ? 'SELECT m.id, m.library_id, m.source_id, m.is_missing, s.is_active as owner_active FROM MediaFiles m LEFT JOIN MediaSources s ON s.id = m.source_id WHERE m.file_path = ? COLLATE NOCASE'
        : 'SELECT m.id, m.library_id, m.source_id, m.is_missing, s.is_active as owner_active FROM MediaFiles m LEFT JOIN MediaSources s ON s.id = m.source_id WHERE m.file_path = ?';
      const globalMatch = db.prepare(globalMatchSql).get(fullPath) as { id: number; library_id: number; source_id: number | null; is_missing: number; owner_active: number | null } | undefined;
      if (globalMatch) {
        const mayReclaim = globalMatch.library_id === lib.id &&
          (globalMatch.source_id === null || globalMatch.source_id === source.id || globalMatch.owner_active === 0);
        if (!mayReclaim) {
          progress.skippedFiles = (progress.skippedFiles || 0) + 1;
          continue;
        }
        existing = db.prepare(
          'SELECT id, file_path, relative_path, file_mtime_ms, size_bytes, is_missing, thumbnail_path, metadata_json, media_type FROM MediaFiles WHERE id = ?'
        ).get(globalMatch.id) as typeof existing;
      }
    }
    if (existing && existing.file_path !== fullPath) {
      const collisionSql = process.platform === 'win32'
        ? 'SELECT id FROM MediaFiles WHERE file_path = ? COLLATE NOCASE'
        : 'SELECT id FROM MediaFiles WHERE file_path = ?';
      const collision = db.prepare(collisionSql).get(fullPath) as { id: number } | undefined;
      if (collision && collision.id !== existing.id) {
        progress.skippedFiles = (progress.skippedFiles || 0) + 1;
        continue;
      }
    }

    if (existing && existing.file_mtime_ms === stat.mtimeMs && existing.size_bytes === stat.size &&
        existing.is_missing === 0 && existing.media_type === mediaType && existing.file_path === fullPath) {
      seenIds.add(existing.id);
      seenIdForCurrentFile = existing.id;
      syncCatalogRecord(db, lib.id, existing.id, mediaType, fileName, relativePath, ext, existing.metadata_json);
      db.prepare('UPDATE MediaFiles SET subtitles_json = ? WHERE id = ?').run(JSON.stringify(subtitles), existing.id);
      const hasMetadata = existing.metadata_json && existing.metadata_json !== '{}';
      const movieGenreRow = mediaType === 'movie'
        ? db.prepare('SELECT genres_json FROM Movies WHERE media_file_id = ?').get(existing.id) as { genres_json: string } | undefined
        : undefined;
      const needsMovieGenreProbe = mediaType === 'movie' &&
        !hasGenreEntries(movieGenreRow?.genres_json) &&
        !hasCompletedGenreProbe(existing.metadata_json);
      const seriesGenreRow = mediaType === 'episode'
        ? db.prepare('SELECT sr.genres_json FROM Episodes ep JOIN Series sr ON sr.id = ep.series_id WHERE ep.media_file_id = ?').get(existing.id) as { genres_json: string } | undefined
        : undefined;
      const needsSeriesGenreProbe = mediaType === 'episode' &&
        !hasGenreEntries(seriesGenreRow?.genres_json) &&
        !hasCompletedSeriesGenreProbe(existing.metadata_json);
      const needsMusicVideoProbe = (mediaType === 'music' || mediaType === 'video') &&
        !hasCompletedMusicVideoProbe(existing.metadata_json);
      const sidecar = mediaType === 'movie'
        ? findMovieArtworkForFile(fullPath)
        : mediaType === 'episode'
          ? findSidecarArtwork(path.dirname(fullPath), 'season')
          : null;
      const thumbnailName = path.basename(existing.thumbnail_path || '');
      const manualMoviePoster = mediaType === 'movie' && thumbnailName.startsWith('poster_movie_');
      const automaticArtwork = mediaType === 'movie'
        ? thumbnailName.startsWith('auto_movie_')
        : mediaType === 'episode'
          ? thumbnailName.startsWith('auto_episode_')
          : false;
      let sidecarIsNewer = Boolean(sidecar && !manualMoviePoster && !automaticArtwork);
      if (sidecar && automaticArtwork && existing.thumbnail_path && fs.existsSync(existing.thumbnail_path)) {
        try {
          sidecarIsNewer = fs.statSync(sidecar).mtimeMs > fs.statSync(existing.thumbnail_path).mtimeMs;
        } catch {
          sidecarIsNewer = false;
        }
      }

      let seriesArtworkIsNewer = false;
      if (mediaType === 'episode') {
        const parsed = parseEpisodeFilename(relativePath);
        const seriesTitle = parsed?.seriesTitle || path.basename(path.dirname(relativePath)) || 'Serie';
        const seriesFolder = findSeriesFolder(fullPath, rootDir, seriesTitle);
        const seriesSidecar = findSidecarArtwork(seriesFolder, 'series');
        if (seriesSidecar) {
          const seriesPoster = db.prepare(
            'SELECT sr.poster_path FROM Episodes ep JOIN Series sr ON sr.id = ep.series_id WHERE ep.media_file_id = ?'
          ).get(existing.id) as { poster_path: string } | undefined;
          const currentPoster = String(seriesPoster?.poster_path || '');
          if (!path.basename(currentPoster).startsWith('poster_series_')) {
            if (!path.basename(currentPoster).startsWith('auto_series_') || !fs.existsSync(currentPoster)) {
              seriesArtworkIsNewer = true;
            } else {
              try {
                seriesArtworkIsNewer = fs.statSync(seriesSidecar).mtimeMs > fs.statSync(currentPoster).mtimeMs;
              } catch {
                seriesArtworkIsNewer = false;
              }
            }
          }
        }
      }

      if (!existing.thumbnail_path || (mediaType === 'music' && !hasMetadata) ||
          needsMovieGenreProbe || needsSeriesGenreProbe || needsMusicVideoProbe || sidecarIsNewer || seriesArtworkIsNewer) {
        if (options.queueMetadata !== false) {
          probeMediaIds.add(existing.id);
          enqueueProbe(db, existing.id, fullPath, mediaType);
        }
      }
      continue;
    }

    if (existing) {
      if (existing.media_type !== mediaType) {
        if (existing.media_type === 'movie') {
          db.prepare('DELETE FROM Movies WHERE media_file_id = ?').run(existing.id);
        } else if (existing.media_type === 'episode') {
          const oldEpisode = db.prepare('SELECT series_id, season_id FROM Episodes WHERE media_file_id = ?').get(existing.id) as { series_id: number; season_id: number } | undefined;
          db.prepare('DELETE FROM Episodes WHERE media_file_id = ?').run(existing.id);
          if (oldEpisode) {
            db.prepare('DELETE FROM Seasons WHERE id = ? AND NOT EXISTS (SELECT 1 FROM Episodes WHERE season_id = ?)').run(oldEpisode.season_id, oldEpisode.season_id);
            db.prepare('DELETE FROM Series WHERE id = ? AND NOT EXISTS (SELECT 1 FROM Episodes WHERE series_id = ?)').run(oldEpisode.series_id, oldEpisode.series_id);
          }
        }
      }
      db.prepare(
        "UPDATE MediaFiles SET library_id = ?, source_id = ?, file_path = ?, file_name = ?, relative_path = ?, media_type = ?, extension = ?, size_bytes = ?, file_mtime_ms = ?, mime_type = ?, subtitles_json = ?, is_missing = 0, updated_at = datetime('now') WHERE id = ?"
      ).run(lib.id, source.id, fullPath, fileName, relativePath, mediaType, ext, stat.size, stat.mtimeMs, mimeType, JSON.stringify(subtitles), existing.id);
      seenIds.add(existing.id);
      seenIdForCurrentFile = existing.id;
      syncCatalogRecord(db, lib.id, existing.id, mediaType, fileName, relativePath, ext, existing.metadata_json);
      progress.updatedFiles += 1;
      if (options.queueMetadata !== false) {
        probeMediaIds.add(existing.id);
        enqueueProbe(db, existing.id, fullPath, mediaType);
      }
    } else {
      const insertRes = db.prepare(
        'INSERT INTO MediaFiles (library_id, source_id, file_path, file_name, relative_path, media_type, extension, mime_type, size_bytes, subtitles_json, file_mtime_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(lib.id, source.id, fullPath, fileName, relativePath, mediaType, ext, mimeType, stat.size, JSON.stringify(subtitles), stat.mtimeMs);
      const mediaId = Number(insertRes.lastInsertRowid);
      seenIds.add(mediaId);
      seenIdForCurrentFile = mediaId;
      syncCatalogRecord(db, lib.id, mediaId, mediaType, fileName, relativePath, ext);
      progress.addedFiles += 1;
      if (options.queueMetadata !== false) {
        probeMediaIds.add(mediaId);
        enqueueProbe(db, mediaId, fullPath, mediaType);
      }
    }
    } catch (error) {
      if (seenIdForCurrentFile !== undefined) seenIds.delete(seenIdForCurrentFile);
      const previouslyIndexed = existingByPath.get(normalizePathKey(fullPath));
      if (previouslyIndexed) seenIds.add(previouslyIndexed.id);
      try {
        db.exec("ROLLBACK TO SAVEPOINT zy_scan_file");
        db.exec("RELEASE SAVEPOINT zy_scan_file");
      } catch {
        // A failed savepoint is isolated to this file; keep scanning the rest.
      }
      progress.errorFiles = (progress.errorFiles || 0) + 1;
      errors.push(fullPath + ': ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      try { db.exec('RELEASE SAVEPOINT zy_scan_file'); } catch { /* rolled back after a file-specific error */ }
      progress.processedFiles = (progress.processedFiles || 0) + 1;
      progress.pendingFiles = Math.max(0, mediaCandidates.length - (progress.processedFiles || 0));
      progress.progressPercent = mediaCandidates.length === 0
        ? 100
        : Math.min(100, Math.round(((progress.processedFiles || 0) / mediaCandidates.length) * 100));
      if ((progress.processedFiles || 0) % 20 === 0 || progress.pendingFiles === 0) {
        onProgress?.({ ...progress });
      }
    }
  }

  // Keep the scan open until metadata and thumbnail jobs queued for this source
  // have finished. Indexing every path is not the same as completing the import.
  const hasPendingProbeJobs = () => [...probeMediaIds].some((id) =>
    activeProbeMediaIds.has(id) || probeQueue.some((job) => job.mediaId === id)
  );
  while (hasPendingProbeJobs()) {
    const pending = [...probeMediaIds].filter((id) =>
      activeProbeMediaIds.has(id) || probeQueue.some((job) => job.mediaId === id)
    ).length;
    progress.metadataPendingFiles = pending;
    progress.pendingFiles = pending;
    progress.progressPercent = mediaCandidates.length > 0 ? 99 : 0;
    onProgress?.({ ...progress });
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
  }
  progress.metadataPendingFiles = 0;
  progress.pendingFiles = 0;
  const failedProbeIds = [...probeMediaIds].filter((id) => failedProbeMediaIds.has(id));
  if (failedProbeIds.length > 0) {
    progress.errorFiles = (progress.errorFiles || 0) + failedProbeIds.length;
    for (const mediaId of failedProbeIds) {
      const item = db.prepare('SELECT file_path FROM MediaFiles WHERE id = ?').get(mediaId) as { file_path: string } | undefined;
      errors.push(String(item?.file_path || ('Media #' + mediaId)) + ': error al leer metadatos o generar miniatura');
      failedProbeMediaIds.delete(mediaId);
    }
  }

  // Only reconcile unseen rows when every folder could be enumerated.
  // Otherwise an ACL/drive error could make thousands of valid files look deleted.
  if (walkResult.errors.length === 0) {
    for (const row of existingRows) {
      if (!seenIds.has(row.id) && row.is_missing === 0) {
        db.prepare("UPDATE MediaFiles SET is_missing = 1, updated_at = datetime('now') WHERE id = ?").run(row.id);
        progress.missingFiles += 1;
      }
    }
  }

  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM MediaFiles WHERE source_id = ? AND is_missing = 0').get(source.id) as { cnt: number };
  const scanHasErrors = (progress.errorFiles || 0) > 0 || errors.length > 0;
  const errorSummary = errors.slice(0, 8).join(' · ');
  db.prepare("UPDATE MediaSources SET is_available = 1, item_count = ?, last_scan_at = datetime('now'), last_error = ?, updated_at = datetime('now') WHERE id = ?")
    .run(countRow.cnt, errorSummary, source.id);
  progress.status = scanHasErrors ? 'partial' : 'completed';
  if (scanHasErrors) progress.error = errorSummary || (progress.errorFiles + ' incidencias durante el escaneo');
  progress.pendingFiles = 0;
  progress.progressPercent = walkResult.errors.length > 0 ? null : 100;
  onProgress?.({ ...progress });
  return progress;
}

function updateLibraryItemCount(db: DatabaseSync, libraryId: number): void {
  db.prepare(
    "UPDATE Libraries SET item_count = (SELECT COUNT(*) FROM MediaFiles m JOIN MediaSources s ON s.id = m.source_id WHERE m.library_id = Libraries.id AND s.is_active = 1 AND m.is_missing = 0), last_scan_at = datetime('now') WHERE id = ?"
  ).run(libraryId);
}

function hasGenreEntries(genresJson: string | undefined): boolean {
  if (!genresJson) return false;
  try {
    const value: unknown = JSON.parse(genresJson);
    return Array.isArray(value) && value.some((item) => typeof item === 'string' && item.trim().length > 0);
  } catch {
    return false;
  }
}

function hasCompletedGenreProbe(metadataJson: string | undefined): boolean {
  if (!metadataJson) return false;
  try {
    const metadata = JSON.parse(metadataJson) as Record<string, unknown>;
    return metadata.__zy_genres_checked === '1';
  } catch {
    return false;
  }
}

function hasCompletedMusicVideoProbe(metadataJson: string | undefined): boolean {
  if (!metadataJson) return false;
  try {
    const metadata = JSON.parse(metadataJson) as Record<string, unknown>;
    return metadata.__zy_music_video_checked === '1';
  } catch {
    return false;
  }
}

function hasCompletedSeriesGenreProbe(metadataJson: string | undefined): boolean {
  if (!metadataJson) return false;
  try {
    const metadata = JSON.parse(metadataJson) as Record<string, unknown>;
    return metadata.__zy_series_genres_checked === '1';
  } catch {
    return false;
  }
}

function readMetadataJson(metadataJson: string | undefined): Record<string, string> {
  if (!metadataJson) return {};
  try {
    return JSON.parse(metadataJson) as Record<string, string>;
  } catch {
    return {};
  }
}

function syncCatalogRecord(
  db: DatabaseSync,
  libraryId: number,
  mediaFileId: number,
  mediaType: string,
  fileName: string,
  relativePath: string,
  ext: string,
  metadataJson?: string,
): void {
  if (mediaType === 'movie') {
    const parsed = parseMovieFilename(fileName);
    let metadata: Record<string, string> = {};
    if (metadataJson) {
      try {
        metadata = JSON.parse(metadataJson) as Record<string, string>;
      } catch {
        metadata = {};
      }
    }
    // New files are classified after FFprobe reads their embedded tags.
    // Existing catalog rows can be backfilled immediately from stored tags or folder labels.
    const inferredGenres = metadataJson ? inferMovieGenres(relativePath, metadata) : [];
    db.prepare('INSERT OR IGNORE INTO Movies (media_file_id, title, original_title, year, format, genres_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(mediaFileId, parsed.title, parsed.title, parsed.year, ext.slice(1).toUpperCase(), JSON.stringify(inferredGenres));
    if (inferredGenres.length > 0) {
      db.prepare("UPDATE Movies SET genres_json = ? WHERE media_file_id = ? AND (genres_json IS NULL OR trim(genres_json) = '' OR genres_json = '[]')")
        .run(JSON.stringify(inferredGenres), mediaFileId);
    }
    return;
  }
  if (mediaType === 'episode') {
    const parsed = parseEpisodeFilename(relativePath);
    const seriesTitle = parsed?.seriesTitle || path.basename(path.dirname(relativePath)) || 'Serie';
    const seasonNum = parsed?.seasonNumber ?? 1;
    const episodeNum = parsed?.episodeNumber ?? 1;
    const episodeTitle = parsed?.episodeTitle || path.basename(fileName, ext);
    db.prepare('INSERT OR IGNORE INTO Series (library_id, title, year) VALUES (?, ?, ?)')
      .run(libraryId, seriesTitle, parsed?.year ?? null);
    const seriesRow = db.prepare('SELECT id FROM Series WHERE library_id = ? AND title = ?').get(libraryId, seriesTitle) as { id: number };
    db.prepare('INSERT OR IGNORE INTO Seasons (series_id, season_number, title) VALUES (?, ?, ?)').run(seriesRow.id, seasonNum, 'Temporada ' + seasonNum);
    const seasonRow = db.prepare('SELECT id FROM Seasons WHERE series_id = ? AND season_number = ?').get(seriesRow.id, seasonNum) as { id: number };
    db.prepare('INSERT OR IGNORE INTO Episodes (series_id, season_id, media_file_id, season_number, episode_number, title) VALUES (?, ?, ?, ?, ?, ?)')
      .run(seriesRow.id, seasonRow.id, mediaFileId, seasonNum, episodeNum, episodeTitle);
    const currentGenres = db.prepare('SELECT genres_json FROM Series WHERE id = ?').get(seriesRow.id) as { genres_json: string } | undefined;
    if (!hasGenreEntries(currentGenres?.genres_json)) {
      const inferredGenres = inferSeriesGenres(relativePath, readMetadataJson(metadataJson));
      if (inferredGenres.length > 0) {
        db.prepare("UPDATE Series SET genres_json = ? WHERE id = ? AND (genres_json IS NULL OR trim(genres_json) = '' OR genres_json = '[]')")
          .run(JSON.stringify(inferredGenres), seriesRow.id);
      }
    }
  }
}

function findSeriesFolder(filePath: string, sourceRoot: string, seriesTitle: string): string {
  const root = path.resolve(sourceRoot);
  let current = path.resolve(path.dirname(filePath));
  const ancestors: string[] = [];

  while (current === root || current.startsWith(root + path.sep)) {
    ancestors.push(current);
    if (current === root) break;
    current = path.dirname(current);
  }

  const normalizedTitle = seriesTitle.trim().toLocaleLowerCase();
  const exact = ancestors.find((candidate) =>
    path.basename(candidate).trim().toLocaleLowerCase() === normalizedTitle
  );
  if (exact) return exact;
  // Common layout: Library/Series/Season 01/Episode.mkv.
  return ancestors.length > 1 ? ancestors[1] : (ancestors[0] || root);
}

function sidecarNeedsConversion(sourcePath: string, outputPath: string): boolean {
  if (!fs.existsSync(outputPath)) return true;
  try {
    return fs.statSync(sourcePath).mtimeMs > fs.statSync(outputPath).mtimeMs;
  } catch {
    return true;
  }
}

export async function waitForProbeQueue(): Promise<void> {
  while (probeWorkerRunning || probeQueue.length > 0) {
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
}

function enqueueProbe(db: DatabaseSync, mediaId: number, filePath: string, mediaType: string): void {
  if (activeProbeMediaIds.has(mediaId) || probeQueue.some((job) => job.mediaId === mediaId)) return;
  failedProbeMediaIds.delete(mediaId);
  probeQueue.push({ mediaId, filePath, mediaType });
  if (!probeWorkerRunning) void processProbeQueue(db);
}

async function processProbeQueue(db: DatabaseSync): Promise<void> {
  probeWorkerRunning = true;
  try {
    while (probeQueue.length > 0) {
      const job = probeQueue.shift()!;
      activeProbeMediaIds.add(job.mediaId);
      try {
      // Ignore queued work for a media record rolled back after a per-file error.
      const stillRegistered = db.prepare('SELECT 1 AS present FROM MediaFiles WHERE id = ?').get(job.mediaId);
      if (!stillRegistered) continue;
      const agent = getSetting<string>(db, 'metadataAgent', 'local_ffprobe');
      let duration = 0;
      if (agent === 'local_ffprobe') {
        const info = await probeMediaFile(job.filePath);
        if (!info) throw new Error('FFprobe no pudo leer el archivo');
        {
          duration = info.durationSec;
          const resolution = info.height >= 2160 ? '4K UHD'
            : info.height >= 1080 ? '1080p'
              : info.height >= 720 ? '720p'
                : info.height > 0 ? String(info.height) + 'p' : '';
          const storedMetadata = job.mediaType === 'movie'
            ? { ...info.metadata, __zy_genres_checked: '1' }
            : job.mediaType === 'episode'
              ? { ...info.metadata, __zy_series_genres_checked: '1' }
              : job.mediaType === 'music' || job.mediaType === 'video'
                ? { ...info.metadata, __zy_music_video_checked: '1' }
                : info.metadata;
          db.prepare("UPDATE MediaFiles SET duration_sec = ?, width = ?, height = ?, video_codec = ?, audio_codec = ?, bitrate = ?, container = ?, metadata_json = ?, updated_at = datetime('now') WHERE id = ?")
            .run(info.durationSec, info.width, info.height, info.videoCodec, info.audioCodec, info.bitrate, info.container, JSON.stringify(storedMetadata), job.mediaId);
          syncMusicVideoMetadata(db, job.mediaId, job.mediaType, info.metadata);
          if (job.mediaType === 'movie') {
            const inferredGenres = inferMovieGenres(job.filePath, info.metadata);
            if (inferredGenres.length > 0) {
              db.prepare("UPDATE Movies SET genres_json = ? WHERE media_file_id = ? AND (genres_json IS NULL OR trim(genres_json) = '' OR genres_json = '[]')")
                .run(JSON.stringify(inferredGenres), job.mediaId);
            }
          } else if (job.mediaType === 'episode') {
            const seriesGenres = inferSeriesGenres(job.filePath, info.metadata);
            if (seriesGenres.length > 0) {
              db.prepare(
                "UPDATE Series SET genres_json = ? WHERE id = (SELECT series_id FROM Episodes WHERE media_file_id = ?) AND (genres_json IS NULL OR trim(genres_json) = '' OR genres_json = '[]')"
              ).run(JSON.stringify(seriesGenres), job.mediaId);
            }
          }
          db.prepare('UPDATE Movies SET duration_sec = ?, resolution = ? WHERE media_file_id = ?').run(info.durationSec, resolution, job.mediaId);
          db.prepare('UPDATE Episodes SET duration_sec = ? WHERE media_file_id = ?').run(info.durationSec, job.mediaId);
        }
      } else if (job.mediaType === 'music' || job.mediaType === 'video') {
        // Filename-only mode has no tag probe to run. Mark the pass as checked
        // so large libraries do not enqueue the same item on every rescan.
        const row = db.prepare('SELECT metadata_json FROM MediaFiles WHERE id = ?').get(job.mediaId) as { metadata_json: string } | undefined;
        let previous: Record<string, string> = {};
        try { previous = JSON.parse(String(row?.metadata_json || '{}')) as Record<string, string>; } catch { previous = {}; }
        const tags = Object.fromEntries(Object.entries(previous).filter(([key]) => !key.startsWith('__zy_')));
        db.prepare("UPDATE MediaFiles SET metadata_json = ?, updated_at = datetime('now') WHERE id = ?")
          .run(JSON.stringify({ ...previous, __zy_music_video_checked: '1' }), job.mediaId);
        syncMusicVideoMetadata(db, job.mediaId, job.mediaType, tags);
      }
      const thumbPath = await generateThumbnailForMedia(job.mediaId, job.filePath, job.mediaType, duration);
      if (thumbPath) {
        const currentMedia = db.prepare('SELECT thumbnail_path FROM MediaFiles WHERE id = ?').get(job.mediaId) as { thumbnail_path: string } | undefined;
        const hasManualMoviePoster = job.mediaType === 'movie' &&
          path.basename(String(currentMedia?.thumbnail_path || '')).startsWith('poster_movie_');

        if (!hasManualMoviePoster) {
          db.prepare('UPDATE MediaFiles SET thumbnail_path = ? WHERE id = ?').run(thumbPath, job.mediaId);
        }
        if (job.mediaType === 'movie' && !hasManualMoviePoster) {
          db.prepare(
            "UPDATE Movies SET poster_path = CASE WHEN poster_path = '' OR poster_path LIKE 'auto_%' OR poster_path LIKE 'media_%' THEN ? ELSE poster_path END WHERE media_file_id = ?"
          ).run(thumbPath, job.mediaId);
        }
        if (job.mediaType === 'episode') {
          db.prepare(
            "UPDATE Episodes SET still_path = CASE WHEN still_path = '' OR still_path LIKE 'auto_%' OR still_path LIKE 'media_%' THEN ? ELSE still_path END WHERE media_file_id = ?"
          ).run(thumbPath, job.mediaId);
        }
      }

      if (job.mediaType === 'episode') {
        const episode = db.prepare(
          `SELECT ep.series_id, ep.season_id, sr.title AS series_title,
                  sr.poster_path AS series_poster_path, se.poster_path AS season_poster_path,
                  ms.folder_path AS source_root
           FROM Episodes ep
           JOIN Series sr ON sr.id = ep.series_id
           JOIN Seasons se ON se.id = ep.season_id
           JOIN MediaFiles mf ON mf.id = ep.media_file_id
           LEFT JOIN MediaSources ms ON ms.id = mf.source_id
           WHERE ep.media_file_id = ?`
        ).get(job.mediaId) as {
          series_id: number; season_id: number; series_title: string;
          series_poster_path: string; season_poster_path: string; source_root: string | null;
        } | undefined;

        if (episode) {
          const thumbnailsDir = getThumbnailsDir();
          const sourceRoot = episode.source_root || path.parse(path.resolve(job.filePath)).root;
          const seriesFolder = findSeriesFolder(job.filePath, sourceRoot, episode.series_title);

          const seriesPosterName = path.basename(episode.series_poster_path || '');
          const seriesPosterIsAutomatic = !seriesPosterName ||
            seriesPosterName.startsWith('auto_') ||
            seriesPosterName.startsWith('media_') ||
            seriesPosterName.startsWith('series_');
          const seriesSidecar = findSidecarArtwork(seriesFolder, 'series');
          const seriesOutput = path.join(thumbnailsDir, 'auto_series_' + episode.series_id + '.jpg');
          const refreshSeriesPoster = !episode.series_poster_path ||
            (seriesPosterIsAutomatic && Boolean(seriesSidecar) &&
              (!seriesPosterName.startsWith('auto_series_') ||
                !episode.series_poster_path || !fs.existsSync(episode.series_poster_path) ||
                sidecarNeedsConversion(seriesSidecar!, seriesOutput)));

          if (refreshSeriesPoster) {
            const artwork = seriesSidecar
              ? (sidecarNeedsConversion(seriesSidecar, seriesOutput)
                ? await generatePosterFromImage(seriesSidecar, seriesOutput)
                : seriesOutput)
              : '';
            // Use one stable first-episode frame only when no artwork or poster
            // has ever been recorded. Never replace it with every scanned episode.
            const fallback = artwork || (!episode.series_poster_path ? thumbPath : '');
            if (fallback) {
              db.prepare(
                "UPDATE Series SET poster_path = ? WHERE id = ? AND (poster_path IS NULL OR poster_path = '' OR poster_path LIKE 'auto_%' OR poster_path LIKE 'media_%' OR poster_path LIKE 'series_%')"
              ).run(fallback, episode.series_id);
            }
          }

          const seasonPosterName = path.basename(episode.season_poster_path || '');
          const seasonPosterIsAutomatic = !seasonPosterName ||
            seasonPosterName.startsWith('auto_') ||
            seasonPosterName.startsWith('media_') ||
            seasonPosterName.startsWith('season_');
          const seasonFolder = path.dirname(job.filePath);
          const seasonSidecar = findSidecarArtwork(seasonFolder, 'season');
          const seasonOutput = path.join(thumbnailsDir, 'auto_season_' + episode.season_id + '.jpg');
          const refreshSeasonPoster = !episode.season_poster_path ||
            (seasonPosterIsAutomatic && Boolean(seasonSidecar) &&
              (!seasonPosterName.startsWith('auto_season_') ||
                !episode.season_poster_path || !fs.existsSync(episode.season_poster_path) ||
                sidecarNeedsConversion(seasonSidecar!, seasonOutput)));

          if (refreshSeasonPoster) {
            const artwork = seasonSidecar
              ? (sidecarNeedsConversion(seasonSidecar, seasonOutput)
                ? await generatePosterFromImage(seasonSidecar, seasonOutput)
                : seasonOutput)
              : '';
            const fallback = artwork || (!episode.season_poster_path ? thumbPath : '');
            if (fallback) {
              db.prepare(
                "UPDATE Seasons SET poster_path = ? WHERE id = ? AND (poster_path IS NULL OR poster_path = '' OR poster_path LIKE 'auto_%' OR poster_path LIKE 'media_%' OR poster_path LIKE 'season_%')"
              ).run(fallback, episode.season_id);
            }
          }
        }
      }
      } catch (error) {
        // Keep the file indexed and continue with every later queued item.
        // The owning scan reports this as a partial result after the queue drains.
        failedProbeMediaIds.add(job.mediaId);
        console.error('[ZY SHARE] Error procesando metadatos de', job.filePath,
          error instanceof Error ? error.message : String(error));
      } finally {
        activeProbeMediaIds.delete(job.mediaId);
      }
    }
  } finally {
    probeWorkerRunning = false;
    // Defensive restart: a job queued during worker shutdown must not remain stuck.
    if (probeQueue.length > 0) void processProbeQueue(db);
  }
}
