import fs from 'node:fs';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  canAccessLibrary,
  getAuthenticatedUserByStreamTicket,
  getAuthenticatedUserByToken,
  getAuthStatus,
  logActivity,
  loginWithCredentials,
  revokeSession,
  setupInitialAdmin,
  type AuthenticatedUser,
} from '../auth/authService.ts';
import {
  createDatabaseBackup,
  getAllSettings,
  getBackupsDir,
  getThumbnailsDir,
  setSetting,
} from '../database/db.ts';
import { deleteDevice, listActiveSessions, listDevices, setDeviceAuthorization } from '../devices/deviceService.ts';
import { getActiveScanProgress, getMimeTypeForExt, normalizeMediaRoot, scanLibrary, scanLibrarySource } from '../libraries/libraryScanner.ts';
import { proxyHlsResource } from '../live-tv/hlsProxy.ts';
import { createOrImportPlaylist, refreshPlaylist } from '../live-tv/liveTvService.ts';
import { detectFfmpegCapabilities, generatePosterFromImage, generateThumbnailForMedia } from '../media/ffprobeService.ts';
import { createStreamTicket } from '../security/crypto.ts';
import { isPathInsideAnyDirectory, isPathInsideDirectory, sanitizeFolderInput } from '../security/pathGuard.ts';
import { MemoryRateLimiter } from '../security/rateLimit.ts';
import { streamFileWithRange } from '../streaming/rangeStreamer.ts';
import { convertSubtitleFileToVtt } from '../streaming/subtitleService.ts';
import { makeGenreSlug, MUSIC_VIDEO_TYPES, musicVideoEligibilitySql, setManualMediaGenres } from '../libraries/musicVideoCatalog.ts';
import { isLibraryCategory, LIBRARY_CATEGORIES } from '../../../shared/libraryCategories.ts';
import {
  clearPlaybackHeartbeat,
  detectLanAddresses,
  getDiskStats,
  getRealDashboardStats,
  registerPlaybackHeartbeat,
} from '../system/systemInfo.ts';
import { getTranscodeStatus, isBrowserNativelyCompatible, stopTranscodeJob, streamTranscodedMedia } from '../transcoding/transcoder.ts';
import { createUser, deleteUser, listRoles, listUsers, updateUser } from '../users/userService.ts';

declare module 'fastify' {
  interface FastifyRequest {
    zyUser?: AuthenticatedUser;
  }
}

export interface WebSocketBroadcastHub {
  broadcast: (event: string, payload: unknown) => void;
}

export function registerApiRoutes(
  app: FastifyInstance,
  db: DatabaseSync,
  getRunningPort: () => number,
  wsHub: WebSocketBroadcastHub
): void {
  const loginLimiter = new MemoryRateLimiter(15, 60_000);
  const proxyLimiter = new MemoryRateLimiter(300, 60_000);

  function extractBearerToken(req: FastifyRequest): string {
    const auth = req.headers.authorization;
    if (!auth) return '';
    if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
    return '';
  }

  function authenticateRequest(req: FastifyRequest, allowStreamTicket = false): AuthenticatedUser | null {
    const bearer = extractBearerToken(req);
    if (bearer) {
      const user = getAuthenticatedUserByToken(db, bearer);
      if (user) return user;
    }
    if (allowStreamTicket) {
      const q = req.query as Record<string, string | undefined>;
      if (q?.st) {
        return getAuthenticatedUserByStreamTicket(db, q.st);
      }
    }
    return null;
  }

  async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    const user = authenticateRequest(req, false);
    if (!user) {
      reply.code(401).send({ error: 'Sesión no válida o expirada' });
      return;
    }
    req.zyUser = user;
  }

  async function requireAdmin(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    await requireAuth(req, reply);
    if (reply.sent) return;
    if (!req.zyUser?.permissions.admin && req.zyUser?.roleName !== 'Administrador') {
      reply.code(403).send({ error: 'Acceso restringido a administradores' });
    }
  }

  function getAuthorizedLibraryDirs(): string[] {
    const rows = db.prepare('SELECT folder_path FROM MediaSources WHERE is_active = 1').all() as Array<{ folder_path: string }>;
    return rows.map((r) => path.resolve(r.folder_path));
  }

  function findMediaSourceByPath(folderPath: string, excludeId?: number): { id: number; library_id: number; is_active: number } | { id: number } | undefined {
    const pathPredicate = process.platform === 'win32' ? 'folder_path = ? COLLATE NOCASE' : 'folder_path = ?';
    const sql = excludeId === undefined
      ? 'SELECT id, library_id, is_active FROM MediaSources WHERE ' + pathPredicate
      : 'SELECT id FROM MediaSources WHERE ' + pathPredicate + ' AND id <> ?';
    return (excludeId === undefined
      ? db.prepare(sql).get(folderPath)
      : db.prepare(sql).get(folderPath, excludeId)) as { id: number; library_id: number; is_active: number } | { id: number } | undefined;
  }

  function getMusicAlbumKey(row: { relative_path: string; file_name: string; metadata_json?: string }): { key: string; title: string; artist: string } {
    let tags: Record<string, string> = {};
    try {
      const parsed = JSON.parse(String(row.metadata_json || '{}')) as Record<string, unknown>;
      tags = Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key.toLowerCase(), String(value ?? '').trim()]));
    } catch {
      tags = {};
    }
    const normalizedPath = String(row.relative_path || row.file_name).replace(/\\/g, '/');
    const parts = normalizedPath.split('/').filter(Boolean);
    const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : 'Raíz';
    const album = tags.album || folder.split('/').pop() || 'Sin álbum';
    const artist = tags.album_artist || tags.albumartist || tags.artist || 'Artista desconocido';
    const key = tags.album
      ? 'album:' + artist.toLowerCase() + ':' + album.toLowerCase()
      : 'folder:' + folder.toLowerCase();
    return { key, title: album, artist };
  }

  function assertMediaFileAccessible(user: AuthenticatedUser, mediaId: number) {
    const media = db
      .prepare(
        `SELECT m.*, COALESCE(s.folder_path, l.folder_path) AS source_folder_path,
                l.name as library_name, l.category as library_category, s.is_active as source_active
         FROM MediaFiles m
         JOIN Libraries l ON l.id = m.library_id
         LEFT JOIN MediaSources s ON s.id = m.source_id
         WHERE m.id = ? AND m.is_missing = 0`
      )
      .get(mediaId) as Record<string, unknown> | undefined;

    if (!media) return { ok: false as const, code: 404, error: 'Archivo multimedia no encontrado' };
    if (!canAccessLibrary(user, Number(media.library_id))) {
      return { ok: false as const, code: 403, error: 'No tienes permiso para acceder a esta biblioteca' };
    }
    if (media.source_active === 0) {
      return { ok: false as const, code: 404, error: 'La fuente de este archivo fue retirada del catálogo' };
    }
    const filePath = String(media.file_path);
    const libFolder = String(media.source_folder_path);
    if (!isPathInsideDirectory(filePath, libFolder)) {
      return { ok: false as const, code: 403, error: 'Ruta fuera de la biblioteca autorizada' };
    }
    return { ok: true as const, media };
  }

  // ==================== AUTH ROUTES ====================
  app.get('/api/auth/status', async () => {
    return getAuthStatus(db);
  });

  app.post('/api/auth/setup', async (req, reply) => {
    const body = (req.body || {}) as {
      username?: string;
      displayName?: string;
      password?: string;
      deviceName?: string;
    };
    try {
      const result = setupInitialAdmin(db, {
        username: body.username || '',
        displayName: body.displayName,
        password: body.password || '',
        deviceName: body.deviceName,
        userAgent: req.headers['user-agent'] || '',
        ipAddress: req.ip,
      });
      return result;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Error en configuración inicial' });
    }
  });

  app.post('/api/auth/login', async (req, reply) => {
    const rl = loginLimiter.consume(`login:${req.ip}`);
    if (!rl.allowed) {
      return reply
        .code(429)
        .header('Retry-After', String(rl.retryAfterSec))
        .send({ error: 'Demasiados intentos de inicio de sesión. Intenta más tarde.' });
    }

    const body = (req.body || {}) as {
      username?: string;
      password?: string;
      deviceName?: string;
      deviceType?: string;
    };
    try {
      const result = loginWithCredentials(db, {
        username: body.username || '',
        password: body.password || '',
        deviceName: body.deviceName,
        deviceType: body.deviceType,
        userAgent: req.headers['user-agent'] || '',
        ipAddress: req.ip,
      });
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Credenciales inválidas';
      const code = msg.includes('autorización') ? 403 : 401;
      return reply.code(code).send({ error: msg });
    }
  });

  app.get('/api/auth/me', { preHandler: requireAuth }, async (req) => {
    const user = req.zyUser!;
    const streamTicket = createStreamTicket(user.sessionId, user.id);
    return { user, streamTicket };
  });

  app.post('/api/auth/logout', { preHandler: requireAuth }, async (req) => {
    const user = req.zyUser!;
    clearPlaybackHeartbeat(user.sessionId);
    revokeSession(db, user.sessionId);
    logActivity(db, user.id, 'logout', 'security', 'Cierre de sesión manual', req.ip);
    return { ok: true };
  });

  app.patch('/api/auth/preferences', { preHandler: requireAuth }, async (req) => {
    const user = req.zyUser!;
    const body = (req.body || {}) as {
      displayName?: string;
      preferences?: Record<string, unknown>;
    };
    const updated = updateUser(db, user.id, {
      displayName: body.displayName,
      preferences: body.preferences,
    });
    return { user: updated };
  });

  // ==================== SYSTEM & DASHBOARD ====================
  app.get('/api/system/dashboard', { preHandler: requireAuth }, async () => {
    return getRealDashboardStats(db, getRunningPort());
  });

  app.get('/api/system/diagnostics', { preHandler: requireAdmin }, async () => {
    const caps = await detectFfmpegCapabilities(true);
    let sqliteCheck = 'ok';
    try {
      const row = db.prepare('PRAGMA quick_check').get() as Record<string, string>;
      sqliteCheck = Object.values(row)[0] || 'ok';
    } catch (err) {
      sqliteCheck = err instanceof Error ? err.message : 'error';
    }

    const dataDir = path.dirname(getRealDashboardStats(db, getRunningPort()).database.path);
    const backupsDir = getBackupsDir();
    let dataWritable = false;
    try {
      fs.accessSync(dataDir, fs.constants.W_OK);
      dataWritable = true;
    } catch {
      dataWritable = false;
    }

    return {
      timestamp: new Date().toISOString(),
      node: {
        version: process.version,
        platform: os.platform(),
        arch: os.arch(),
        pid: process.pid,
        uptimeSec: Math.floor(process.uptime()),
      },
      database: {
        status: sqliteCheck,
        writable: dataWritable,
        path: getRealDashboardStats(db, getRunningPort()).database.path,
      },
      ffmpeg: caps,
      network: {
        runningPort: getRunningPort(),
        lanAddresses: detectLanAddresses(getRunningPort()),
      },
      storage: getDiskStats(dataDir),
      backupsDir,
    };
  });

  app.get('/api/system/browse-fs', { preHandler: requireAdmin }, async (req, reply) => {
    const q = (req.query || {}) as { path?: string };
    const envRoot = process.env.ZY_ALLOWED_MEDIA_ROOT?.trim();
    // With no path, Windows administrators start at "Este equipo" and can
    // browse every mounted drive instead of being trapped in the home folder.
    if (!q.path?.trim() && os.platform() === 'win32' && !envRoot) {
      const drives = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i) + ':\\')
        .filter((drive) => {
          try { return fs.existsSync(drive) && fs.statSync(drive).isDirectory(); } catch { return false; }
        })
        .map((drive) => ({ name: drive, path: drive }));
      return { currentPath: 'Este equipo', parentPath: null, directories: drives };
    }
    // On Linux/macOS the server-side picker starts at the filesystem root.
    // When an explicit allowlisted media root exists, never browse outside it.
    const fallbackRoot = envRoot ? path.resolve(envRoot) : path.parse(path.resolve('/')).root;
    const targetRaw = q.path?.trim() || fallbackRoot;

    let resolved: string;
    try {
      resolved = sanitizeFolderInput(targetRaw);
    } catch {
      return reply.code(400).send({ error: 'Ruta inválida' });
    }

    if (envRoot && !isPathInsideDirectory(resolved, path.resolve(envRoot))) {
      return reply.code(403).send({ error: 'Ruta fuera del directorio raíz permitido' });
    }

    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      return reply.code(404).send({ error: 'La carpeta no existe' });
    }

    try {
      const entries = fs.readdirSync(resolved, { withFileTypes: true });
      const directories = entries
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => ({
          name: e.name,
          path: path.join(resolved, e.name),
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 150);

      const parent = path.dirname(resolved);
      return {
        currentPath: resolved,
        parentPath: parent !== resolved ? parent : null,
        directories,
      };
    } catch {
      return reply.code(403).send({ error: 'Sin permisos para leer esta carpeta' });
    }
  });

  // ==================== LIBRARIES ====================
  app.get('/api/libraries', { preHandler: requireAuth }, async (req) => {
    const user = req.zyUser!;
    const rows = db.prepare('SELECT * FROM Libraries ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    const sources = db.prepare('SELECT * FROM MediaSources ORDER BY library_id ASC, id ASC').all() as Array<Record<string, unknown>>;
    return {
      libraries: rows
        .filter((library) => canAccessLibrary(user, Number(library.id)))
        .map((library) => ({
          ...library,
          sources: sources.filter((source) => Number(source.library_id) === Number(library.id)),
        })),
      scans: getActiveScanProgress(),
    };
  });

  app.post('/api/libraries', { preHandler: requireAdmin }, async (req, reply) => {
    const body = (req.body || {}) as {
      name?: string; category?: string; folderPath?: string; autoScan?: boolean;
      createIfMissing?: boolean; isPrivate?: boolean;
    };
    const name = (body.name || '').trim();
    const category = body.category === undefined
      ? 'Películas'
      : (typeof body.category === 'string' ? body.category.trim() : '');
    if (!isLibraryCategory(category)) {
      return reply.code(400).send({
        error: 'Categoría de biblioteca no válida. Opciones disponibles: ' + LIBRARY_CATEGORIES.join(', '),
      });
    }
    if (!name) return reply.code(400).send({ error: 'El nombre de la biblioteca es obligatorio' });
    if (!body.folderPath?.trim()) return reply.code(400).send({ error: 'La ruta de la carpeta es obligatoria' });

    let folderPath: string;
    try { folderPath = normalizeMediaRoot(body.folderPath); }
    catch { return reply.code(400).send({ error: 'Ruta de carpeta inválida' }); }

    try {
      if (!fs.existsSync(folderPath)) {
        if (body.createIfMissing) fs.mkdirSync(folderPath, { recursive: true });
        else return reply.code(400).send({ error: 'La carpeta especificada no existe en el servidor: ' + folderPath });
      }
      if (!fs.statSync(folderPath).isDirectory()) return reply.code(400).send({ error: 'La ruta indicada no es un directorio' });

      const duplicate = findMediaSourceByPath(folderPath) as { id: number; library_id: number; is_active: number } | undefined;
      const matchingLibrary = db.prepare(
        'SELECT id FROM Libraries WHERE name = ? COLLATE NOCASE AND category = ? COLLATE NOCASE ORDER BY id ASC LIMIT 1'
      ).get(name, category) as { id: number } | undefined;

      let libraryId: number;
      let sourceId: number;
      if (duplicate) {
        if (!matchingLibrary || duplicate.library_id !== matchingLibrary.id) {
          return reply.code(409).send({ error: 'Esta carpeta ya pertenece a otra biblioteca o fuente' });
        }
        libraryId = duplicate.library_id;
        sourceId = duplicate.id;
        if (duplicate.is_active === 1) {
          return reply.code(409).send({ error: 'Esta carpeta ya está agregada a esa biblioteca' });
        }
        db.prepare("UPDATE MediaSources SET is_active = 1, updated_at = datetime('now') WHERE id = ?").run(sourceId);
      } else if (matchingLibrary) {
        libraryId = matchingLibrary.id;
        const createdSource = db.prepare(
          'INSERT INTO MediaSources (library_id, name, folder_path) VALUES (?, ?, ?)'
        ).run(libraryId, path.basename(folderPath) || name, folderPath);
        sourceId = Number(createdSource.lastInsertRowid);
      } else {
        db.exec('BEGIN IMMEDIATE');
        try {
          const createdLibrary = db.prepare(
            'INSERT INTO Libraries (name, category, folder_path, auto_scan, is_private) VALUES (?, ?, ?, ?, ?)'
          ).run(name, category, folderPath, body.autoScan === false ? 0 : 1, body.isPrivate ? 1 : 0);
          libraryId = Number(createdLibrary.lastInsertRowid);
          const createdSource = db.prepare(
            'INSERT INTO MediaSources (library_id, name, folder_path) VALUES (?, ?, ?)'
          ).run(libraryId, path.basename(folderPath) || name, folderPath);
          sourceId = Number(createdSource.lastInsertRowid);
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      }

      logActivity(db, req.zyUser!.id, 'library_source_added', 'libraries',
        'Fuente "' + folderPath + '" agregada a "' + name + '"', req.ip);
      const scanResult = await scanLibrarySource(db, libraryId, sourceId, (p) => wsHub.broadcast('scan_progress', p));
      const library = db.prepare('SELECT * FROM Libraries WHERE id = ?').get(libraryId);
      const source = db.prepare('SELECT * FROM MediaSources WHERE id = ?').get(sourceId);
      return { library, source, scan: scanResult, reusedLibrary: Boolean(matchingLibrary) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo registrar la fuente multimedia';
      return reply.code(msg.includes('UNIQUE') ? 409 : 400).send({ error: msg });
    }
  });

  app.post('/api/libraries/:id/sources', { preHandler: requireAdmin }, async (req, reply) => {
    const libraryId = Number((req.params as { id: string }).id);
    const library = db.prepare('SELECT id, name FROM Libraries WHERE id = ?').get(libraryId) as
      | { id: number; name: string } | undefined;
    if (!library) return reply.code(404).send({ error: 'Biblioteca no encontrada' });
    const body = (req.body || {}) as { folderPath?: string; createIfMissing?: boolean };
    if (!body.folderPath?.trim()) return reply.code(400).send({ error: 'La ruta de la fuente es obligatoria' });

    let folderPath: string;
    try { folderPath = normalizeMediaRoot(body.folderPath); }
    catch { return reply.code(400).send({ error: 'Ruta de carpeta inválida' }); }
    try {
      if (!fs.existsSync(folderPath)) {
        if (body.createIfMissing) fs.mkdirSync(folderPath, { recursive: true });
        else return reply.code(400).send({ error: 'La carpeta no existe o no está disponible: ' + folderPath });
      }
      if (!fs.statSync(folderPath).isDirectory()) return reply.code(400).send({ error: 'La ruta indicada no es un directorio' });

      const pathPredicate = process.platform === 'win32'
        ? 'folder_path = ? COLLATE NOCASE'
        : 'folder_path = ?';
      const duplicate = db.prepare(
        'SELECT id, library_id, is_active FROM MediaSources WHERE ' + pathPredicate
      ).get(folderPath) as
        | { id: number; library_id: number; is_active: number } | undefined;
      let sourceId: number;
      if (duplicate) {
        if (duplicate.library_id !== libraryId) return reply.code(409).send({ error: 'Esta carpeta ya está asignada a otra biblioteca' });
        if (duplicate.is_active === 1) return reply.code(409).send({ error: 'Esta carpeta ya está agregada a esta biblioteca' });
        sourceId = duplicate.id;
        db.prepare("UPDATE MediaSources SET is_active = 1, updated_at = datetime('now') WHERE id = ?").run(sourceId);
      } else {
        const result = db.prepare('INSERT INTO MediaSources (library_id, name, folder_path) VALUES (?, ?, ?)')
          .run(libraryId, path.basename(folderPath) || library.name, folderPath);
        sourceId = Number(result.lastInsertRowid);
      }
      const scan = await scanLibrarySource(db, libraryId, sourceId, (p) => wsHub.broadcast('scan_progress', p));
      logActivity(db, req.zyUser!.id, 'library_source_added', 'libraries',
        'Fuente "' + folderPath + '" agregada a "' + library.name + '"', req.ip);
      return { source: db.prepare('SELECT * FROM MediaSources WHERE id = ?').get(sourceId), scan };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo agregar la fuente';
      return reply.code(message.includes('UNIQUE') ? 409 : 400).send({ error: message });
    }
  });

  app.post('/api/libraries/:id/sources/:sourceId/scan', { preHandler: requireAdmin }, async (req, reply) => {
    const libraryId = Number((req.params as { id: string }).id);
    const sourceId = Number((req.params as { sourceId: string }).sourceId);
    try {
      const scan = await scanLibrarySource(db, libraryId, sourceId, (p) => wsHub.broadcast('scan_progress', p));
      return { scan };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Error al escanear la fuente' });
    }
  });

  app.patch('/api/libraries/:id/sources/:sourceId', { preHandler: requireAdmin }, async (req, reply) => {
    const libraryId = Number((req.params as { id: string }).id);
    const sourceId = Number((req.params as { sourceId: string }).sourceId);
    const source = db.prepare('SELECT * FROM MediaSources WHERE id = ? AND library_id = ? AND is_active = 1').get(sourceId, libraryId) as
      | { id: number; library_id: number; name: string; folder_path: string } | undefined;
    if (!source) return reply.code(404).send({ error: 'Fuente multimedia no encontrada' });
    const body = (req.body || {}) as { folderPath?: string };
    if (!body.folderPath?.trim()) return reply.code(400).send({ error: 'La nueva ruta es obligatoria' });
    let nextPath: string;
    try { nextPath = normalizeMediaRoot(body.folderPath); }
    catch { return reply.code(400).send({ error: 'La nueva ruta no es válida' }); }
    if (!fs.existsSync(nextPath) || !fs.statSync(nextPath).isDirectory()) {
      return reply.code(400).send({ error: 'La nueva carpeta no existe o no está disponible' });
    }
    const collision = findMediaSourceByPath(nextPath, sourceId);
    if (collision) return reply.code(409).send({ error: 'Esa ruta ya está registrada como otra fuente' });
    const previousPath = source.folder_path;
    db.prepare("UPDATE MediaSources SET name = ?, folder_path = ?, is_available = 1, last_error = '', updated_at = datetime('now') WHERE id = ?")
      .run(path.basename(nextPath) || source.name, nextPath, sourceId);
    db.prepare('UPDATE Libraries SET folder_path = ? WHERE id = ? AND folder_path = ?')
      .run(nextPath, libraryId, previousPath);
    const scan = await scanLibrarySource(db, libraryId, sourceId, (p) => wsHub.broadcast('scan_progress', p));
    logActivity(db, req.zyUser!.id, 'library_source_updated', 'libraries',
      'Ruta de fuente #' + sourceId + ' actualizada', req.ip);
    return { source: db.prepare('SELECT * FROM MediaSources WHERE id = ?').get(sourceId), scan };
  });

  app.delete('/api/libraries/:id/sources/:sourceId', { preHandler: requireAdmin }, async (req, reply) => {
    const libraryId = Number((req.params as { id: string }).id);
    const sourceId = Number((req.params as { sourceId: string }).sourceId);
    const source = db.prepare('SELECT id, name, folder_path FROM MediaSources WHERE id = ? AND library_id = ? AND is_active = 1')
      .get(sourceId, libraryId) as { id: number; name: string; folder_path: string } | undefined;
    if (!source) return reply.code(404).send({ error: 'Fuente multimedia no encontrada' });
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare("UPDATE MediaSources SET is_active = 0, is_available = 0, last_error = 'Fuente retirada por el administrador', updated_at = datetime('now') WHERE id = ?")
        .run(sourceId);
      // Soft removal: preserve MediaFiles IDs, artwork, metadata, favourites and
      // playback history. Only hide the files belonging to this source.
      db.prepare("UPDATE MediaFiles SET is_missing = 1, updated_at = datetime('now') WHERE source_id = ?").run(sourceId);
      const fallback = db.prepare('SELECT folder_path FROM MediaSources WHERE library_id = ? AND is_active = 1 ORDER BY id ASC LIMIT 1')
        .get(libraryId) as { folder_path: string } | undefined;
      if (fallback) {
        db.prepare('UPDATE Libraries SET folder_path = ? WHERE id = ?').run(fallback.folder_path, libraryId);
      }
      db.prepare(
        'UPDATE Libraries SET item_count = (SELECT COUNT(*) FROM MediaFiles m JOIN MediaSources s ON s.id = m.source_id WHERE m.library_id = ? AND s.is_active = 1 AND m.is_missing = 0) WHERE id = ?'
      ).run(libraryId, libraryId);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    logActivity(db, req.zyUser!.id, 'library_source_removed', 'libraries',
      'Fuente "' + source.name + '" retirada de la biblioteca #' + libraryId, req.ip);
    return { ok: true, retainedMediaRecords: true };
  });

  app.patch('/api/libraries/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body || {}) as { name?: string; category?: string; autoScan?: boolean; isPrivate?: boolean; showRecent?: boolean };
    const existing = db.prepare('SELECT id, is_private FROM Libraries WHERE id = ?').get(id) as
      | { id: number; is_private: number }
      | undefined;
    if (!existing) return reply.code(404).send({ error: 'Biblioteca no encontrada' });

    const nextCategory = body.category === undefined
      ? undefined
      : (typeof body.category === 'string' ? body.category.trim() : '');
    if (body.category !== undefined && !isLibraryCategory(nextCategory)) {
      return reply.code(400).send({
        error: 'Categoría de biblioteca no válida. Opciones disponibles: ' + LIBRARY_CATEGORIES.join(', '),
      });
    }

    if (body.isPrivate !== undefined && Boolean(existing.is_private) !== body.isPrivate) {
      // Never inherit old broad-library grants when a public library becomes
      // private. The administrator must explicitly select each permitted user.
      db.prepare('UPDATE Libraries SET is_private = ? WHERE id = ?').run(body.isPrivate ? 1 : 0, id);
      const accounts = db.prepare('SELECT id, allowed_library_ids_json FROM Users').all() as
        Array<{ id: number; allowed_library_ids_json: string }>;
      for (const account of accounts) {
        let currentIds: number[] = [];
        try {
          const parsed = JSON.parse(account.allowed_library_ids_json || '[]');
          if (Array.isArray(parsed)) currentIds = parsed.map(Number).filter((value) => Number.isInteger(value) && value > 0);
        } catch {
          currentIds = [];
        }
        const nextIds = currentIds.filter((libraryId) => libraryId !== id);
        if (nextIds.length !== currentIds.length) {
          db.prepare("UPDATE Users SET allowed_library_ids_json = ?, updated_at = datetime('now') WHERE id = ?")
            .run(JSON.stringify(nextIds), account.id);
        }
      }
    }

    if (body.name?.trim()) {
      db.prepare('UPDATE Libraries SET name = ? WHERE id = ?').run(body.name.trim(), id);
    }
    if (nextCategory !== undefined) {
      db.prepare('UPDATE Libraries SET category = ? WHERE id = ?').run(nextCategory, id);
    }
    if (body.autoScan !== undefined) {
      db.prepare('UPDATE Libraries SET auto_scan = ? WHERE id = ?').run(body.autoScan ? 1 : 0, id);
    }
    if (body.showRecent !== undefined) {
      db.prepare('UPDATE Libraries SET show_recent = ? WHERE id = ?').run(body.showRecent ? 1 : 0, id);
    }
    return { library: db.prepare('SELECT * FROM Libraries WHERE id = ?').get(id) };
  });

  app.put('/api/libraries/:id/access', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const library = db.prepare('SELECT id, is_private FROM Libraries WHERE id = ?').get(id) as
      | { id: number; is_private: number }
      | undefined;
    if (!library) return reply.code(404).send({ error: 'Biblioteca no encontrada' });
    if (Number(library.is_private) !== 1) {
      return reply.code(400).send({ error: 'Solo se asignan usuarios individualmente a bibliotecas privadas' });
    }
    const body = (req.body || {}) as { userIds?: number[] };
    const requested = Array.isArray(body.userIds) ? [...new Set(body.userIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
    const knownRows = db.prepare(`SELECT id FROM Users WHERE id IN (${requested.length ? requested.map(() => '?').join(',') : 'NULL'})`).all(...requested) as Array<{ id: number }>;
    const allowed = new Set(knownRows.map((row) => row.id));
    const users = db.prepare('SELECT id, allowed_library_ids_json FROM Users').all() as Array<{ id: number; allowed_library_ids_json: string }>;
    for (const account of users) {
      let ids: number[] = [];
      try {
        const parsed = JSON.parse(account.allowed_library_ids_json || '[]');
        if (Array.isArray(parsed)) ids = parsed.map(Number).filter((value) => Number.isInteger(value) && value > 0);
      } catch {
        ids = [];
      }
      const next = allowed.has(account.id)
        ? [...new Set([...ids, id])]
        : ids.filter((libraryId) => libraryId !== id);
      db.prepare("UPDATE Users SET allowed_library_ids_json = ?, updated_at = datetime('now') WHERE id = ?")
        .run(JSON.stringify(next), account.id);
    }
    logActivity(db, req.zyUser!.id, 'library_access_updated', 'libraries', `Accesos de biblioteca privada #${id} actualizados`, req.ip);
    return { ok: true, userIds: [...allowed] };
  });

  app.delete('/api/libraries/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const existing = db.prepare('SELECT name FROM Libraries WHERE id = ?').get(id) as { name: string } | undefined;
    if (!existing) return reply.code(404).send({ error: 'Biblioteca no encontrada' });
    db.prepare('DELETE FROM Libraries WHERE id = ?').run(id);
    logActivity(db, req.zyUser!.id, 'library_deleted', 'libraries', `Biblioteca '${existing.name}' eliminada`, req.ip);
    return { ok: true };
  });

  app.post('/api/libraries/:id/scan', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    try {
      const scan = await scanLibrary(db, id, (p) => wsHub.broadcast('scan_progress', p));
      return { scan };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Error al escanear' });
    }
  });

  // Upload a real media file directly into an authorized library folder
  app.post('/api/libraries/:id/upload', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const lib = db.prepare('SELECT id, folder_path FROM Libraries WHERE id = ?').get(id) as
      | { id: number; folder_path: string }
      | undefined;
    if (!lib) return reply.code(404).send({ error: 'Biblioteca no encontrada' });

    const body = (req.body || {}) as { fileName?: string; base64Data?: string };
    const rawName = path.basename((body.fileName || '').trim());
    if (!rawName || !body.base64Data) {
      return reply.code(400).send({ error: 'Archivo o nombre inválido' });
    }

    const cleanName = rawName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    const targetPath = path.resolve(lib.folder_path, cleanName);
    if (!isPathInsideDirectory(targetPath, lib.folder_path)) {
      return reply.code(403).send({ error: 'Ruta de destino inválida' });
    }

    const buf = Buffer.from(body.base64Data, 'base64');
    fs.writeFileSync(targetPath, buf);
    const scan = await scanLibrary(db, id, (p) => wsHub.broadcast('scan_progress', p));
    logActivity(db, req.zyUser!.id, 'media_uploaded', 'libraries', `Archivo '${cleanName}' subido`, req.ip);
    return { ok: true, fileName: cleanName, scan };
  });

  // Stream browser-selected files directly to the media library. The relative
  // folder path preserves the directory structure selected on the user's PC.
  app.put('/api/libraries/:id/upload-file', {
    preHandler: requireAdmin,
    bodyLimit: 2 * 1024 * 1024 * 1024,
  }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const library = db.prepare('SELECT id, name FROM Libraries WHERE id = ?').get(id) as
      | { id: number; name: string }
      | undefined;
    if (!library) return reply.code(404).send({ error: 'Biblioteca no encontrada' });

    const query = (req.query || {}) as { relativePath?: string; sourceId?: string };
    const requestedSourceId = Number(query.sourceId || 0);
    const source = requestedSourceId
      ? db.prepare('SELECT id, folder_path FROM MediaSources WHERE id = ? AND library_id = ? AND is_active = 1').get(requestedSourceId, id) as { id: number; folder_path: string } | undefined
      : db.prepare('SELECT id, folder_path FROM MediaSources WHERE library_id = ? AND is_active = 1 ORDER BY id ASC LIMIT 1').get(id) as { id: number; folder_path: string } | undefined;
    if (!source) return reply.code(404).send({ error: 'Fuente activa de la biblioteca no encontrada' });
    const sourceRoot = source.folder_path;
    const requestedPath = String(query.relativePath || '').trim().replace(/\\/g, '/');
    const segments = requestedPath.split('/').filter(Boolean);
    if (
      !requestedPath ||
      requestedPath.startsWith('/') ||
      /^[a-zA-Z]:/.test(requestedPath) ||
      segments.some((part) => part === '.' || part === '..')
    ) {
      return reply.code(400).send({ error: 'Ruta relativa del archivo inválida' });
    }
    const safeSegments = segments.map((part) => part.replace(/[<>:"|?*\x00-\x1f]/g, '_').trim()).filter(Boolean);
    if (safeSegments.length === 0) return reply.code(400).send({ error: 'Nombre de archivo inválido' });
    const relativePath = safeSegments.join(path.sep);
    const targetPath = path.resolve(sourceRoot, relativePath);
    if (!isPathInsideDirectory(targetPath, sourceRoot)) {
      return reply.code(403).send({ error: 'La ruta de destino sale de la biblioteca autorizada' });
    }

    const body = req.body as NodeJS.ReadableStream | undefined;
    if (!body || typeof (body as { pipe?: unknown }).pipe !== 'function') {
      return reply.code(400).send({ error: 'No se recibió el contenido binario del archivo' });
    }

    try {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      await pipeline(body, fs.createWriteStream(targetPath, { flags: 'w' }));
      logActivity(db, req.zyUser!.id, 'media_uploaded', 'libraries', `Archivo '${relativePath}' subido a '${sourceRoot}'`, req.ip);
      return { ok: true, relativePath };
    } catch (err) {
      try { if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath); } catch { /* ignore partial-file cleanup */ }
      return reply.code(500).send({ error: err instanceof Error ? err.message : 'No se pudo guardar el archivo' });
    }
  });

  // ==================== CATALOG & METADATA ====================
  app.get('/api/catalog/home', { preHandler: requireAuth }, async (req) => {
    const user = req.zyUser!;
    const homeSectionErrors: string[] = [];
    const runHomeSection = <T>(section: string, query: () => T, fallback: T): T => {
      try {
        return query();
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        homeSectionErrors.push(section);
        console.error('[ZY SHARE] /api/catalog/home section failed:', {
          section,
          message: detail,
          stack: error instanceof Error ? error.stack : undefined,
        });
        return fallback;
      }
    };
    const allLibs = runHomeSection(
      'accessibleLibraries',
      () => db.prepare('SELECT id FROM Libraries').all() as Array<{ id: number }>,
      [],
    );
    const allowedIds = runHomeSection(
      'libraryPermissions',
      () => allLibs.map((library) => library.id).filter((id) => canAccessLibrary(user, id)),
      [],
    );
    if (allowedIds.length === 0) {
      return {
        continueWatching: [],
        recentlyPlayedMusicVideos: [],
        recentlyAdded: [],
        recentCatalogItems: [],
        mostPlayed: [],
        favorites: [],
        myList: [],
        recommendations: [],
        sectionErrors: homeSectionErrors,
      };
    }

    const placeholders = allowedIds.map(() => '?').join(',');

    const continueWatching = runHomeSection('continueWatching', () => db
      .prepare(
        `SELECT h.position_sec, h.duration_sec, h.last_played_at,
                m.id as media_file_id, m.file_name, m.media_type, m.thumbnail_path, m.extension, m.duration_sec as total_duration_sec,
                mv.id as movie_id, mv.title as movie_title,
                ep.id as episode_id, ep.title as episode_title, ep.season_number, ep.episode_number,
                sr.id as series_id, sr.title as series_title
         FROM PlaybackHistory h
         JOIN MediaFiles m ON m.id = h.media_file_id
         LEFT JOIN Movies mv ON mv.media_file_id = m.id
         LEFT JOIN Episodes ep ON ep.media_file_id = m.id
         LEFT JOIN Series sr ON sr.id = ep.series_id
         WHERE h.user_id = ? AND h.completed = 0 AND h.position_sec > 0 AND m.is_missing = 0 AND m.media_type <> 'photo' AND m.library_id IN (${placeholders})
         ORDER BY h.last_played_at DESC
         LIMIT 12`
      )
      .all(user.id, ...allowedIds), []);

    const recentlyPlayedMusicVideos = runHomeSection('recentlyPlayedMusicVideos', () => db
      .prepare(
        `SELECT m.*, m.id AS media_file_id, h.last_played_at
         FROM PlaybackHistory h
         JOIN MediaFiles m ON m.id = h.media_file_id
         JOIN Libraries l ON l.id = m.library_id
         WHERE h.user_id = ? AND m.is_missing = 0
           AND m.media_type IN ('music', 'video')
           AND m.library_id IN (${placeholders})
           AND (
             m.media_type = 'music'
             OR ${musicVideoEligibilitySql('m')}
           )
         ORDER BY h.last_played_at DESC, m.id DESC
         LIMIT 16`
      )
      .all(user.id, ...allowedIds), []);

    const recentlyAdded = runHomeSection('recentlyAdded', () => db
      .prepare(
        `WITH ranked_recent AS (
           SELECT m.id as media_file_id, m.file_name, m.media_type, m.duration_sec,
                  m.width, m.height, m.size_bytes, m.thumbnail_path, m.created_at,
                  l.category as library_category,
                  mv.id as movie_id, mv.title as movie_title, mv.year as movie_year, mv.resolution,
                  ep.id as episode_id, ep.title as episode_title, ep.season_number, ep.episode_number,
                  sr.id as series_id, sr.title as series_title,
                  ROW_NUMBER() OVER (PARTITION BY l.category ORDER BY m.created_at DESC, m.id DESC) as recent_rank
           FROM MediaFiles m
           JOIN Libraries l ON l.id = m.library_id
           LEFT JOIN Movies mv ON mv.media_file_id = m.id
           LEFT JOIN Episodes ep ON ep.media_file_id = m.id
           LEFT JOIN Series sr ON sr.id = ep.series_id
           WHERE m.is_missing = 0 AND m.media_type IN ('music', 'video') AND l.show_recent = 1 AND m.library_id IN (${placeholders})
         )
         SELECT * FROM ranked_recent
         WHERE recent_rank <= 10
         ORDER BY created_at DESC, media_file_id DESC
         LIMIT 100`
      )
      .all(...allowedIds), []);

    const mostPlayed = runHomeSection('mostPlayed', () => db
      .prepare(
        `SELECT m.id as media_file_id, m.file_name, m.media_type, m.duration_sec, m.play_count, m.thumbnail_path,
                mv.id as movie_id, mv.title as movie_title,
                sr.title as series_title, ep.season_number, ep.episode_number
         FROM MediaFiles m
         LEFT JOIN Movies mv ON mv.media_file_id = m.id
         LEFT JOIN Episodes ep ON ep.media_file_id = m.id
         LEFT JOIN Series sr ON sr.id = ep.series_id
         WHERE m.is_missing = 0 AND m.media_type <> 'photo' AND m.play_count > 0 AND m.library_id IN (${placeholders})
         ORDER BY m.play_count DESC
         LIMIT 12`
      )
      .all(...allowedIds), []);

    const favorites = runHomeSection('favorites', () => (db
      .prepare(
        `SELECT f.target_type, f.target_id,
                m.id as media_file_id, m.file_name, m.media_type, m.thumbnail_path, m.duration_sec,
                mv.title as movie_title, sr.title as series_title,
                CASE
                  WHEN f.target_type = 'media' THEN m.library_id
                  WHEN f.target_type = 'movie' THEN (SELECT mf.library_id FROM Movies fm JOIN MediaFiles mf ON mf.id = fm.media_file_id WHERE fm.id = f.target_id)
                  WHEN f.target_type = 'series' THEN sr.library_id
                  ELSE NULL
                END as library_id
         FROM Favorites f
         LEFT JOIN MediaFiles m ON f.target_type = 'media' AND m.id = f.target_id
         LEFT JOIN Movies mv ON (f.target_type = 'movie' AND mv.id = f.target_id) OR (mv.media_file_id = m.id)
         LEFT JOIN Series sr ON f.target_type = 'series' AND sr.id = f.target_id
         WHERE f.user_id = ?
         ORDER BY f.created_at DESC`
      )
      .all(user.id) as Array<Record<string, unknown>>)
      .filter((item) => item.media_type !== 'photo' && (item.library_id == null || canAccessLibrary(user, Number(item.library_id)))), [] as Array<Record<string, unknown>>);

    const myList = runHomeSection('myList', () => (db
      .prepare(
        `SELECT ml.target_type, ml.target_id,
                m.id as media_file_id, m.file_name, m.media_type, m.thumbnail_path, m.duration_sec,
                mv.title as movie_title, sr.title as series_title,
                CASE
                  WHEN ml.target_type = 'media' THEN m.library_id
                  WHEN ml.target_type = 'movie' THEN (SELECT mf.library_id FROM Movies fm JOIN MediaFiles mf ON mf.id = fm.media_file_id WHERE fm.id = ml.target_id)
                  WHEN ml.target_type = 'series' THEN sr.library_id
                  ELSE NULL
                END as library_id
         FROM MyList ml
         LEFT JOIN MediaFiles m ON ml.target_type = 'media' AND m.id = ml.target_id
         LEFT JOIN Movies mv ON (ml.target_type = 'movie' AND mv.id = ml.target_id) OR (mv.media_file_id = m.id)
         LEFT JOIN Series sr ON ml.target_type = 'series' AND sr.id = ml.target_id
         WHERE ml.user_id = ?
         ORDER BY ml.created_at DESC`
      )
      .all(user.id) as Array<Record<string, unknown>>)
      .filter((item) => item.library_id == null || canAccessLibrary(user, Number(item.library_id))), [] as Array<Record<string, unknown>>);

    // Recommendations purely derived from items actually inside user's authorized library
    const recommendations = runHomeSection('recommendations', () => db
      .prepare(
        `SELECT m.id as media_file_id, m.file_name, m.media_type, m.duration_sec, m.thumbnail_path,
                mv.id as movie_id, mv.title as movie_title, mv.year as movie_year, mv.genres_json
         FROM MediaFiles m
         LEFT JOIN Movies mv ON mv.media_file_id = m.id
         WHERE m.is_missing = 0 AND m.media_type <> 'photo' AND m.library_id IN (${placeholders})
           AND m.id NOT IN (SELECT COALESCE(media_file_id, -1) FROM PlaybackHistory WHERE user_id = ? AND completed = 1)
         ORDER BY m.play_count DESC, m.created_at DESC
         LIMIT 10`
      )
      .all(...allowedIds, user.id), []);

    // One "recent" card per movie and per series. Series are sourced from
    // the Series table, not Episodes, so adding another season or episode
    // never duplicates an existing show or resets its original added date.
    const recentCatalogItems = runHomeSection('recentCatalogItems', () => db.prepare(
      `SELECT * FROM (
         SELECT 'movie' AS item_type, mv.id AS item_id, m.id AS media_file_id,
                mv.title AS title, mv.year AS year, mv.created_at AS added_at
         FROM Movies mv
         JOIN MediaFiles m ON m.id = mv.media_file_id
         WHERE m.is_missing = 0 AND m.media_type = 'movie' AND m.library_id IN (${placeholders})

         UNION ALL

         SELECT 'series' AS item_type, sr.id AS item_id,
                (SELECT ep.media_file_id
                 FROM Episodes ep
                 JOIN MediaFiles mf ON mf.id = ep.media_file_id
                 WHERE ep.series_id = sr.id AND mf.is_missing = 0
                 ORDER BY ep.season_number ASC, ep.episode_number ASC LIMIT 1) AS media_file_id,
                sr.title AS title, sr.year AS year, sr.created_at AS added_at
         FROM Series sr
         WHERE sr.library_id IN (${placeholders})
           AND EXISTS (
             SELECT 1 FROM Episodes ep
             JOIN MediaFiles mf ON mf.id = ep.media_file_id
             WHERE ep.series_id = sr.id AND mf.is_missing = 0
           )
       )
       ORDER BY datetime(added_at) DESC, item_type ASC, item_id DESC
       LIMIT 25`
    ).all(...allowedIds, ...allowedIds), []);

    return {
      continueWatching,
      recentlyPlayedMusicVideos,
      recentlyAdded,
      recentCatalogItems,
      mostPlayed,
      favorites,
      myList,
      recommendations,
      sectionErrors: homeSectionErrors,
    };
  });

  app.get('/api/catalog/movies', { preHandler: requireAuth }, async (req) => {
    const user = req.zyUser!;
    const q = ((req.query as { q?: string }).q || '').trim().toLowerCase();
    const rows = db
      .prepare(
        `SELECT mv.*, m.library_id, m.file_name, m.size_bytes, m.width, m.height, m.video_codec, m.audio_codec,
                m.extension, m.thumbnail_path, m.subtitles_json, m.play_count as media_play_count,
                (SELECT 1 FROM Favorites f WHERE f.user_id = ? AND ((f.target_type = 'media' AND f.target_id = m.id) OR (f.target_type = 'movie' AND f.target_id = mv.id))) as is_favorite,
                (SELECT 1 FROM MyList ml WHERE ml.user_id = ? AND ml.target_type = 'media' AND ml.target_id = m.id) as in_my_list
         FROM Movies mv
         JOIN MediaFiles m ON m.id = mv.media_file_id
         WHERE m.is_missing = 0
         ORDER BY mv.title ASC`
      )
      .all(user.id, user.id) as Array<Record<string, unknown>>;

    const filtered = rows.filter((r) => {
      if (!canAccessLibrary(user, Number(r.library_id))) return false;
      if (q && !String(r.title).toLowerCase().includes(q) && !String(r.genres_json).toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    return { movies: filtered };
  });

  app.get('/api/catalog/posters/:kind/:id', async (req, reply) => {
    const user = authenticateRequest(req, true);
    if (!user) return reply.code(401).send({ error: 'No autorizado' });
    const params = req.params as { kind: string; id: string };
    const id = Number(params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return reply.code(400).send({ error: 'Identificador inválido' });

    let record: { library_id: number; poster_path: string } | undefined;
    if (params.kind === 'series') {
      record = db.prepare(
        `SELECT s.library_id,
                COALESCE(NULLIF(s.poster_path, ''), (
                  SELECT m.thumbnail_path FROM Episodes ep
                  JOIN MediaFiles m ON m.id = ep.media_file_id
                  WHERE ep.series_id = s.id AND m.is_missing = 0 AND m.thumbnail_path <> ''
                  ORDER BY ep.season_number ASC, ep.episode_number ASC LIMIT 1
                )) AS poster_path
         FROM Series s WHERE s.id = ?`
      ).get(id) as typeof record;
    } else if (params.kind === 'season') {
      record = db.prepare(
        `SELECT sr.library_id,
                COALESCE(NULLIF(se.poster_path, ''), (
                  SELECT m.thumbnail_path FROM Episodes ep
                  JOIN MediaFiles m ON m.id = ep.media_file_id
                  WHERE ep.season_id = se.id AND m.is_missing = 0 AND m.thumbnail_path <> ''
                  ORDER BY ep.episode_number ASC LIMIT 1
                )) AS poster_path
         FROM Seasons se JOIN Series sr ON sr.id = se.series_id WHERE se.id = ?`
      ).get(id) as typeof record;
    } else if (params.kind === 'movie') {
      record = db.prepare(
        `SELECT m.library_id, COALESCE(NULLIF(mv.poster_path, ''), m.thumbnail_path) AS poster_path
         FROM Movies mv JOIN MediaFiles m ON m.id = mv.media_file_id WHERE mv.id = ?`
      ).get(id) as typeof record;
    } else {
      return reply.code(404).send({ error: 'Tipo de portada no encontrado' });
    }

    if (!record) return reply.code(404).send({ error: 'Portada no encontrada' });
    if (!canAccessLibrary(user, Number(record.library_id))) {
      return reply.code(403).send({ error: 'No tienes permiso para ver esta biblioteca' });
    }

    const posterPath = String(record.poster_path || '');
    if (!posterPath || !isPathInsideDirectory(posterPath, getThumbnailsDir()) || !fs.existsSync(posterPath)) {
      return reply.code(404).send({ error: 'La portada todavía no está disponible' });
    }

    reply.header('Content-Type', 'image/jpeg');
    reply.header('Cache-Control', 'private, max-age=86400');
    return reply.send(fs.createReadStream(posterPath));
  });

  app.put('/api/catalog/posters/:kind/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const params = req.params as { kind: string; id: string };
    const id = Number(params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return reply.code(400).send({ error: 'Identificador inválido' });

    let libraryId: number | undefined;
    let mediaFileId: number | undefined;
    if (params.kind === 'series') {
      const row = db.prepare('SELECT library_id FROM Series WHERE id = ?').get(id) as { library_id: number } | undefined;
      libraryId = row?.library_id;
    } else if (params.kind === 'season') {
      const row = db.prepare(
        'SELECT sr.library_id FROM Seasons se JOIN Series sr ON sr.id = se.series_id WHERE se.id = ?'
      ).get(id) as { library_id: number } | undefined;
      libraryId = row?.library_id;
    } else if (params.kind === 'movie') {
      const row = db.prepare(
        'SELECT m.library_id, mv.media_file_id FROM Movies mv JOIN MediaFiles m ON m.id = mv.media_file_id WHERE mv.id = ?'
      ).get(id) as { library_id: number; media_file_id: number } | undefined;
      libraryId = row?.library_id;
      mediaFileId = row?.media_file_id;
    } else {
      return reply.code(404).send({ error: 'Tipo de portada no encontrado' });
    }
    if (!libraryId) return reply.code(404).send({ error: 'Elemento de catálogo no encontrado' });

    const body = (req.body || {}) as { fileName?: string; base64Data?: string };
    const encoded = String(body.base64Data || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    if (!encoded || encoded.length > 14_000_000) {
      return reply.code(413).send({ error: 'Selecciona una imagen de hasta 10 MB' });
    }

    const image = Buffer.from(encoded, 'base64');
    if (image.length < 16 || image.length > 10 * 1024 * 1024) {
      return reply.code(400).send({ error: 'La imagen está vacía o supera los 10 MB' });
    }
    const isJpeg = image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
    const isPng = image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const isWebp = image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP';
    if (!isJpeg && !isPng && !isWebp) {
      return reply.code(415).send({ error: 'Formato no compatible. Utiliza JPG, PNG o WebP.' });
    }

    const thumbsDir = getThumbnailsDir();
    fs.mkdirSync(thumbsDir, { recursive: true });
    const extension = isJpeg ? '.jpg' : isPng ? '.png' : '.webp';
    const temporaryPath = path.join(thumbsDir, 'poster-upload-' + randomUUID() + extension);
    const outputPath = path.join(thumbsDir, 'poster_' + params.kind + '_' + id + '.jpg');

    try {
      fs.writeFileSync(temporaryPath, image, { flag: 'wx' });
      const generated = await generatePosterFromImage(temporaryPath, outputPath);
      if (!generated) return reply.code(400).send({ error: 'No se pudo procesar la portada seleccionada' });

      if (params.kind === 'series') {
        db.prepare('UPDATE Series SET poster_path = ? WHERE id = ?').run(generated, id);
      } else if (params.kind === 'season') {
        db.prepare('UPDATE Seasons SET poster_path = ? WHERE id = ?').run(generated, id);
      } else {
        db.prepare('UPDATE Movies SET poster_path = ? WHERE id = ?').run(generated, id);
        if (mediaFileId) db.prepare('UPDATE MediaFiles SET thumbnail_path = ? WHERE id = ?').run(generated, mediaFileId);
      }

      logActivity(db, req.zyUser!.id, 'catalog_poster_updated', 'libraries',
        'Portada manual actualizada (' + params.kind + ' #' + id + ')', req.ip);
      return { ok: true, posterPath: generated };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'No se pudo guardar la portada' });
    } finally {
      try { if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath); } catch { /* temporary cleanup is best-effort */ }
    }
  });

  app.patch('/api/catalog/movies/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body || {}) as {
      title?: string;
      originalTitle?: string;
      overview?: string;
      year?: number | null;
      rating?: string;
      genres?: string[];
    };
    const existing = db.prepare('SELECT id FROM Movies WHERE id = ?').get(id);
    if (!existing) return reply.code(404).send({ error: 'Película no encontrada' });

    db.prepare(
      `UPDATE Movies
       SET title = COALESCE(?, title),
           original_title = COALESCE(?, original_title),
           overview = COALESCE(?, overview),
           year = ?,
           rating = COALESCE(?, rating),
           genres_json = COALESCE(?, genres_json)
       WHERE id = ?`
    ).run(
      body.title?.trim() || null,
      body.originalTitle?.trim() || null,
      body.overview !== undefined ? body.overview : null,
      body.year !== undefined ? body.year : null,
      body.rating !== undefined ? body.rating : null,
      body.genres ? JSON.stringify(body.genres) : null,
      id
    );
    return { movie: db.prepare('SELECT * FROM Movies WHERE id = ?').get(id) };
  });

  app.get('/api/catalog/series', { preHandler: requireAuth }, async (req) => {
    const user = req.zyUser!;
    const rows = db
      .prepare(
        `SELECT s.id, s.library_id, s.title, s.overview, s.year,
                COALESCE(NULLIF(s.poster_path, ''), (
                  SELECT m.thumbnail_path FROM Episodes ep
                  JOIN MediaFiles m ON m.id = ep.media_file_id
                  WHERE ep.series_id = s.id AND m.is_missing = 0 AND m.thumbnail_path <> ''
                  ORDER BY ep.season_number ASC, ep.episode_number ASC LIMIT 1
                )) AS poster_path,
                s.backdrop_path, s.genres_json, s.created_at,
                (SELECT COUNT(*) FROM Seasons se WHERE se.series_id = s.id) as season_count,
                (SELECT COUNT(*) FROM Episodes ep JOIN MediaFiles m ON m.id = ep.media_file_id WHERE ep.series_id = s.id AND m.is_missing = 0) as episode_count,
                (SELECT 1 FROM Favorites f WHERE f.user_id = ? AND f.target_type = 'series' AND f.target_id = s.id) as is_favorite
         FROM Series s
         ORDER BY s.title ASC`
      )
      .all(user.id) as Array<Record<string, unknown>>;

    return { series: rows.filter((r) => canAccessLibrary(user, Number(r.library_id))) };
  });

  app.get('/api/catalog/series/:id', { preHandler: requireAuth }, async (req, reply) => {
    const user = req.zyUser!;
    const id = Number((req.params as { id: string }).id);
    const series = db.prepare(
      `SELECT s.id, s.library_id, s.title, s.overview, s.year,
              COALESCE(NULLIF(s.poster_path, ''), (
                SELECT m.thumbnail_path FROM Episodes ep
                JOIN MediaFiles m ON m.id = ep.media_file_id
                WHERE ep.series_id = s.id AND m.is_missing = 0 AND m.thumbnail_path <> ''
                ORDER BY ep.season_number ASC, ep.episode_number ASC LIMIT 1
              )) AS poster_path,
              s.backdrop_path, s.genres_json, s.created_at
       FROM Series s WHERE s.id = ?`
    ).get(id) as Record<string, unknown> | undefined;
    if (!series) return reply.code(404).send({ error: 'Serie no encontrada' });
    if (!canAccessLibrary(user, Number(series.library_id))) {
      return reply.code(403).send({ error: 'Acceso denegado a esta biblioteca' });
    }

    const seasons = db
      .prepare(
        `SELECT se.id, se.series_id, se.season_number, se.title, se.overview,
                COALESCE(NULLIF(se.poster_path, ''), (
                  SELECT m.thumbnail_path FROM Episodes ep
                  JOIN MediaFiles m ON m.id = ep.media_file_id
                  WHERE ep.season_id = se.id AND m.is_missing = 0 AND m.thumbnail_path <> ''
                  ORDER BY ep.episode_number ASC LIMIT 1
                )) AS poster_path
         FROM Seasons se WHERE se.series_id = ? ORDER BY se.season_number ASC`
      )
      .all(id);
    const episodes = db
      .prepare(
        `SELECT ep.*, m.file_name, m.size_bytes, m.width, m.height, m.extension, m.video_codec, m.audio_codec,
                m.thumbnail_path, m.subtitles_json,
                (SELECT position_sec FROM PlaybackHistory h WHERE h.user_id = ? AND h.media_file_id = m.id ORDER BY h.last_played_at DESC LIMIT 1) as position_sec,
                (SELECT 1 FROM Favorites f WHERE f.user_id = ? AND f.target_type = 'media' AND f.target_id = m.id) as is_favorite
         FROM Episodes ep
         JOIN MediaFiles m ON m.id = ep.media_file_id
         WHERE ep.series_id = ? AND m.is_missing = 0
         ORDER BY ep.season_number ASC, ep.episode_number ASC`
      )
      .all(user.id, user.id, id);

    const isFavorite = Boolean(db.prepare("SELECT 1 FROM Favorites WHERE user_id = ? AND target_type = 'series' AND target_id = ?").get(user.id, id));
    return { series: { ...series, is_favorite: isFavorite ? 1 : 0 }, seasons, episodes };
  });

  app.patch('/api/catalog/series/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body || {}) as { title?: string; overview?: string; year?: number | null; genres?: string[] };
    const existing = db.prepare('SELECT id FROM Series WHERE id = ?').get(id);
    if (!existing) return reply.code(404).send({ error: 'Serie no encontrada' });

    db.prepare(
      `UPDATE Series
       SET title = COALESCE(?, title),
           overview = COALESCE(?, overview),
           year = ?,
           genres_json = COALESCE(?, genres_json)
       WHERE id = ?`
    ).run(
      body.title?.trim() || null,
      body.overview !== undefined ? body.overview : null,
      body.year !== undefined ? body.year : null,
      body.genres ? JSON.stringify(body.genres) : null,
      id
    );
    return { series: db.prepare('SELECT * FROM Series WHERE id = ?').get(id) };
  });


  // ==================== MUSIC & MUSIC-VIDEO GENRES ====================
  app.get('/api/catalog/genres', { preHandler: requireAuth }, async (req) => {
    const scope = String((req.query as { scope?: string }).scope || 'music');
    if (scope !== 'music' && scope !== 'video') return { genres: [] };
    const mediaType = scope === 'music' ? 'music' : 'video';
    const libraries = db.prepare('SELECT id FROM Libraries').all() as Array<{ id: number }>;
    const allowedIds = libraries.map((item) => item.id).filter((id) => canAccessLibrary(req.zyUser!, id));
    if (allowedIds.length === 0) return { genres: [] };
    const placeholders = allowedIds.map(() => '?').join(',');
    const musicVideoOnlyFilter = scope === 'video' ? ' AND ' + musicVideoEligibilitySql('m') : '';
    const rows = db.prepare(
      `SELECT g.id, g.scope, g.name, g.slug, g.image_path, g.sort_order, g.is_custom,
              COUNT(DISTINCT m.id) AS media_count
       FROM MusicVideoGenres g
       LEFT JOIN MediaGenreAssignments a ON a.genre_id = g.id
       LEFT JOIN MediaFiles m ON m.id = a.media_file_id AND m.media_type = ? AND m.is_missing = 0
         AND m.library_id IN (${placeholders}) ${musicVideoOnlyFilter}
       WHERE g.scope = ?
       GROUP BY g.id
       ORDER BY g.sort_order, g.name`
    ).all(mediaType, ...allowedIds, scope) as Array<Record<string, unknown>>;
    const unclassified = db.prepare(
      `SELECT COUNT(*) AS total FROM MediaFiles m
       WHERE m.media_type = ? AND m.is_missing = 0 AND m.library_id IN (${placeholders}) ${musicVideoOnlyFilter}
         AND NOT EXISTS (
           SELECT 1 FROM MediaGenreAssignments a
           JOIN MusicVideoGenres g ON g.id = a.genre_id AND g.scope = ?
           WHERE a.media_file_id = m.id
         )`
    ).get(mediaType, ...allowedIds, scope) as { total: number };
    return {
      genres: rows.map((row) => ({
        ...row,
        media_count: String(row.name) === 'Sin género' ? Number(unclassified.total) : Number(row.media_count),
        image_url: row.image_path ? '/api/catalog/genres/' + row.id + '/image' : '',
      })),
    };
  });

  app.get('/api/catalog/genres/:id/image', async (req, reply) => {
    const user = authenticateRequest(req, true);
    if (!user) return reply.code(401).send({ error: 'No autorizado' });
    const id = Number((req.params as { id: string }).id);
    const genre = db.prepare('SELECT image_path FROM MusicVideoGenres WHERE id = ?').get(id) as { image_path: string } | undefined;
    const imagePath = String(genre?.image_path || '');
    if (!imagePath || !isPathInsideDirectory(imagePath, getThumbnailsDir()) || !fs.existsSync(imagePath)) {
      return reply.code(404).send({ error: 'Imagen del género no encontrada' });
    }
    reply.header('Content-Type', 'image/jpeg');
    reply.header('Cache-Control', 'private, max-age=86400');
    return reply.send(fs.createReadStream(imagePath));
  });

  app.get('/api/admin/music-genres', { preHandler: requireAdmin }, async () => {
    const genres = db.prepare(
      `SELECT g.id, g.scope, g.name, g.slug, g.image_path, g.sort_order, g.is_custom,
              CASE WHEN g.slug = 'sin-genero' THEN
                (SELECT COUNT(*) FROM MediaFiles unclassified
                 WHERE unclassified.is_missing = 0
                   AND unclassified.media_type = CASE WHEN g.scope = 'music' THEN 'music' ELSE 'video' END
                   AND NOT EXISTS (SELECT 1 FROM MediaGenreAssignments ua WHERE ua.media_file_id = unclassified.id)
                   AND (g.scope <> 'video' OR ${musicVideoEligibilitySql('unclassified')}))
              ELSE
                (SELECT COUNT(DISTINCT a.media_file_id) FROM MediaGenreAssignments a
                 JOIN MediaFiles m ON m.id = a.media_file_id
                 WHERE a.genre_id = g.id AND m.is_missing = 0
                   AND (g.scope <> 'video' OR ${musicVideoEligibilitySql('m')}))
              END AS media_count
       FROM MusicVideoGenres g ORDER BY g.scope, g.sort_order, g.name`
    ).all();
    const pending = db.prepare(
      `SELECT m.media_type, COUNT(*) AS total FROM MediaFiles m
       WHERE m.is_missing = 0 AND m.media_type IN ('music','video')
         AND (m.media_type = 'music' OR (m.media_type = 'video' AND ${musicVideoEligibilitySql('m')}))
         AND NOT EXISTS (SELECT 1 FROM MediaGenreAssignments a WHERE a.media_file_id = m.id)
         AND NOT EXISTS (SELECT 1 FROM MediaGenreOverrides o WHERE o.media_file_id = m.id)
       GROUP BY m.media_type`
    ).all();
    return { genres, pending };
  });

  app.post('/api/admin/music-genres', { preHandler: requireAdmin }, async (req, reply) => {
    const body = (req.body || {}) as { scope?: string; name?: string };
    const scope = String(body.scope || '');
    const name = String(body.name || '').trim().slice(0, 80);
    const slug = makeGenreSlug(name);
    if ((scope !== 'music' && scope !== 'video') || !name || !slug || name.toLowerCase() === 'sin género') {
      return reply.code(400).send({ error: 'Indica un nombre válido y el ámbito Música o Vídeos' });
    }
    try {
      const result = db.prepare(
        'INSERT INTO MusicVideoGenres (scope, name, slug, is_custom) VALUES (?, ?, ?, 1)'
      ).run(scope, name, slug);
      logActivity(db, req.zyUser!.id, 'music_genre_created', 'catalog', 'Género ' + name + ' creado en ' + scope, req.ip);
      return { genre: db.prepare('SELECT * FROM MusicVideoGenres WHERE id = ?').get(Number(result.lastInsertRowid)) };
    } catch {
      return reply.code(409).send({ error: 'Ya existe un género con ese nombre en esta sección' });
    }
  });

  app.patch('/api/admin/music-genres/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body || {}) as { name?: string; sortOrder?: number };
    const current = db.prepare('SELECT id, scope, name FROM MusicVideoGenres WHERE id = ?').get(id) as
      | { id: number; scope: string; name: string } | undefined;
    if (!current) return reply.code(404).send({ error: 'Género no encontrado' });
    const name = body.name === undefined ? current.name : String(body.name).trim().slice(0, 80);
    if (!name || (current.name === 'Sin género' && name !== current.name)) {
      return reply.code(400).send({ error: 'El nombre indicado no es válido' });
    }
    try {
      db.prepare(
        "UPDATE MusicVideoGenres SET name = ?, slug = ?, sort_order = COALESCE(?, sort_order), updated_at = datetime('now') WHERE id = ?"
      ).run(name, makeGenreSlug(name), body.sortOrder !== undefined ? Math.max(0, Math.min(999, Math.floor(Number(body.sortOrder) || 0))) : null, id);
      return { genre: db.prepare('SELECT * FROM MusicVideoGenres WHERE id = ?').get(id) };
    } catch {
      return reply.code(409).send({ error: 'Ya existe un género con ese nombre' });
    }
  });

  app.delete('/api/admin/music-genres/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const genre = db.prepare('SELECT id, name FROM MusicVideoGenres WHERE id = ?').get(id) as
      | { id: number; name: string } | undefined;
    if (!genre) return reply.code(404).send({ error: 'Género no encontrado' });
    if (genre.name === 'Sin género') return reply.code(400).send({ error: 'No se puede eliminar la categoría Sin género' });
    const mediaRows = db.prepare('SELECT media_file_id FROM MediaGenreAssignments WHERE genre_id = ?').all(id) as Array<{ media_file_id: number }>;
    db.exec('BEGIN');
    try {
      const override = db.prepare("INSERT INTO MediaGenreOverrides (media_file_id, updated_at) VALUES (?, datetime('now')) ON CONFLICT(media_file_id) DO UPDATE SET updated_at = datetime('now')");
      for (const row of mediaRows) override.run(row.media_file_id);
      db.prepare('DELETE FROM MusicVideoGenres WHERE id = ?').run(id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    logActivity(db, req.zyUser!.id, 'music_genre_deleted', 'catalog', 'Género ' + genre.name + ' eliminado; contenido conservado sin clasificación', req.ip);
    return { ok: true, affectedMedia: mediaRows.length };
  });

  app.put('/api/admin/music-genres/:id/image', { preHandler: requireAdmin, bodyLimit: 15 * 1024 * 1024 }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!db.prepare('SELECT id FROM MusicVideoGenres WHERE id = ?').get(id)) {
      return reply.code(404).send({ error: 'Género no encontrado' });
    }
    const body = (req.body || {}) as { base64Data?: string };
    const encoded = String(body.base64Data || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    if (!encoded || encoded.length > 14_000_000) return reply.code(413).send({ error: 'Selecciona una imagen de hasta 10 MB' });
    const image = Buffer.from(encoded, 'base64');
    const isJpeg = image.length >= 3 && image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
    const isPng = image.length >= 8 && image.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const isWebp = image.length >= 12 && image.toString('ascii',0,4) === 'RIFF' && image.toString('ascii',8,12) === 'WEBP';
    if (image.length > 10 * 1024 * 1024 || (!isJpeg && !isPng && !isWebp)) {
      return reply.code(415).send({ error: 'Imagen no compatible. Utiliza JPG, PNG o WebP de hasta 10 MB.' });
    }
    const thumbsDir = getThumbnailsDir();
    fs.mkdirSync(thumbsDir, { recursive: true });
    const ext = isJpeg ? '.jpg' : isPng ? '.png' : '.webp';
    const temp = path.join(thumbsDir, 'genre-upload-' + randomUUID() + ext);
    const output = path.join(thumbsDir, 'genre_' + id + '.jpg');
    try {
      fs.writeFileSync(temp, image, { flag: 'wx' });
      const generated = await generatePosterFromImage(temp, output);
      if (!generated) return reply.code(400).send({ error: 'No se pudo procesar la imagen' });
      db.prepare('UPDATE MusicVideoGenres SET image_path = ?, updated_at = datetime(\'now\') WHERE id = ?').run(generated, id);
      return { ok: true, imageUrl: '/api/catalog/genres/' + id + '/image' };
    } finally {
      try { if (fs.existsSync(temp)) fs.unlinkSync(temp); } catch { /* best effort */ }
    }
  });

  app.post('/api/admin/music-genres/bulk-assign', { preHandler: requireAdmin }, async (req, reply) => {
    const body = (req.body || {}) as { scope?: string; mediaIds?: number[]; genreIds?: number[]; videoType?: string };
    const scope = String(body.scope || '');
    if (scope !== 'music' && scope !== 'video') return reply.code(400).send({ error: 'Ámbito inválido' });
    const mediaIds = Array.isArray(body.mediaIds) ? [...new Set(body.mediaIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))] : [];
    const genreIds = Array.isArray(body.genreIds) ? [...new Set(body.genreIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))] : [];
    if (mediaIds.length === 0 || mediaIds.length > 500 || genreIds.length > 20) {
      return reply.code(400).send({ error: 'Selecciona entre 1 y 500 elementos y hasta 20 géneros' });
    }
    const expectedType = scope === 'music' ? 'music' : 'video';
    const media = db.prepare('SELECT id FROM MediaFiles WHERE media_type = ? AND is_missing = 0 AND id IN (' + mediaIds.map(() => '?').join(',') + ')').all(expectedType, ...mediaIds) as Array<{ id: number }>;
    if (media.length !== mediaIds.length) return reply.code(400).send({ error: 'La selección contiene archivos no válidos para este ámbito' });
    const genres = genreIds.length
      ? db.prepare("SELECT id FROM MusicVideoGenres WHERE scope = ? AND name <> 'Sin género' AND id IN (" + genreIds.map(() => '?').join(',') + ")").all(scope, ...genreIds) as Array<{ id: number }>
      : [];
    if (genres.length !== genreIds.length) return reply.code(400).send({ error: 'Uno o más géneros no pertenecen a esta sección' });
    if (scope === 'video' && body.videoType !== undefined &&
        !['', ...MUSIC_VIDEO_TYPES].includes(String(body.videoType))) {
      return reply.code(400).send({ error: 'Tipo de vídeo musical no válido' });
    }

    db.exec('BEGIN');
    try {
      for (const item of media) setManualMediaGenres(db, item.id, scope, genreIds);
      if (scope === 'video' && body.videoType !== undefined) {
        const updateType = db.prepare('UPDATE MediaFiles SET music_video_type = ? WHERE id = ?');
        const markTypeOverride = db.prepare('INSERT OR IGNORE INTO MediaVideoTypeOverrides (media_file_id) VALUES (?)');
        for (const item of media) {
          updateType.run(String(body.videoType), item.id);
          markTypeOverride.run(item.id);
        }
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { ok: true, updated: media.length };
  });


  app.get('/api/admin/music-video-candidates', { preHandler: requireAdmin }, async (req) => {
    const query = req.query as { kind?: string; q?: string; eligibleOnly?: string };
    const kind = query.kind === 'video' ? 'video' : 'music';
    const search = String(query.q || '').trim().toLocaleLowerCase().slice(0, 120);
    const where = ['m.media_type = ?', 'm.is_missing = 0'];
    const params: Array<string | number> = [kind];
    // The admin link editor may search every video file, but the pending
    // classification queue must contain only videos already identified as
    // music videos. This keeps personal videos, tutorials, movies and series
    // out of the music taxonomy without preventing deliberate manual pairing.
    if (kind === 'video' && query.eligibleOnly === '1') {
      where.push(musicVideoEligibilitySql('m'));
    }
    if (search) {
      where.push("(LOWER(m.file_name) LIKE ? OR LOWER(COALESCE(m.metadata_json,'')) LIKE ?)");
      const like = '%' + search.replace(/[\\%_]/g, '\\$&') + '%';
      params.push(like, like);
    }
    const rows = db.prepare(
      `SELECT m.id, m.file_name, m.metadata_json, m.media_type, m.music_video_type, m.library_id,
              COALESCE((SELECT json_group_array(g.name) FROM MediaGenreAssignments a
                JOIN MusicVideoGenres g ON g.id = a.genre_id WHERE a.media_file_id = m.id), '[]') AS genres_json,
              COALESCE((SELECT video_media_id FROM MusicVideoLinks WHERE song_media_id = m.id),
                       (SELECT song_media_id FROM MusicVideoLinks WHERE video_media_id = m.id)) AS linked_media_file_id,
              idx.title AS indexed_title, idx.artist AS indexed_artist,
              EXISTS (SELECT 1 FROM MediaGenreOverrides o WHERE o.media_file_id = m.id) AS has_manual_override
       FROM MediaFiles m
       LEFT JOIN MusicVideoMetadataIndex idx ON idx.media_file_id = m.id
       WHERE ${where.join(' AND ')}
       ORDER BY COALESCE(idx.artist, ''), COALESCE(idx.title, ''), m.file_name
       LIMIT 300`
    ).all(...params) as Array<Record<string, unknown>>;
    return { items: rows };
  });

  app.post('/api/admin/music-video-links', { preHandler: requireAdmin }, async (req, reply) => {
    const body = (req.body || {}) as { songMediaId?: number; videoMediaId?: number };
    const songId = Number(body.songMediaId);
    const videoId = Number(body.videoMediaId);
    const song = db.prepare("SELECT id FROM MediaFiles WHERE id = ? AND media_type = 'music' AND is_missing = 0").get(songId);
    const video = db.prepare("SELECT id FROM MediaFiles WHERE id = ? AND media_type = 'video' AND is_missing = 0").get(videoId);
    if (!song || !video || songId === videoId) return reply.code(400).send({ error: 'Selecciona una canción y un videoclip válidos' });
    db.exec('BEGIN');
    try {
      const conflicts = db.prepare(
        'SELECT song_media_id, video_media_id FROM MusicVideoLinks WHERE song_media_id = ? OR video_media_id = ?'
      ).all(songId, videoId) as Array<{ song_media_id: number; video_media_id: number }>;
      const markOverride = db.prepare(
        "INSERT OR IGNORE INTO MusicVideoLinkOverrides (media_file_id) VALUES (?)"
      );
      for (const conflict of conflicts) {
        markOverride.run(conflict.song_media_id);
        markOverride.run(conflict.video_media_id);
      }
      db.prepare('DELETE FROM MusicVideoLinks WHERE song_media_id = ? OR video_media_id = ?').run(songId, videoId);
      db.prepare('DELETE FROM MusicVideoLinkOverrides WHERE media_file_id IN (?, ?)').run(songId, videoId);
      db.prepare("INSERT INTO MusicVideoLinks (song_media_id, video_media_id, source) VALUES (?, ?, 'manual')").run(songId, videoId);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { ok: true };
  });

  app.delete('/api/admin/music-video-links/:songMediaId', { preHandler: requireAdmin }, async (req, reply) => {
    const songId = Number((req.params as { songMediaId: string }).songMediaId);
    const existing = db.prepare('SELECT song_media_id, video_media_id FROM MusicVideoLinks WHERE song_media_id = ?').get(songId) as
      | { song_media_id: number; video_media_id: number } | undefined;
    if (!existing) return { ok: false };
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM MusicVideoLinks WHERE song_media_id = ?').run(songId);
      const markOverride = db.prepare("INSERT OR IGNORE INTO MusicVideoLinkOverrides (media_file_id) VALUES (?)");
      markOverride.run(existing.song_media_id);
      markOverride.run(existing.video_media_id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { ok: true };
  });

  // User-owned music playlists. Favorites and playback history remain in their existing per-user tables.
  app.get('/api/user/music-playlists', { preHandler: requireAuth }, async (req) => {
    const userId = req.zyUser!.id;
    const playlists = db.prepare(
      'SELECT id, name, description, created_at, updated_at FROM UserMusicPlaylists WHERE user_id = ? ORDER BY updated_at DESC'
    ).all(userId) as Array<Record<string, unknown>>;
    return {
      playlists: playlists.map((playlist) => ({
        ...playlist,
        items: db.prepare(
          `SELECT m.id, m.library_id, m.file_name, m.relative_path, m.duration_sec, m.thumbnail_path, m.metadata_json, m.media_type
           FROM UserMusicPlaylistItems i JOIN MediaFiles m ON m.id = i.media_file_id
           WHERE i.playlist_id = ? AND m.media_type = 'music' AND m.is_missing = 0
           ORDER BY i.position, i.added_at`
        ).all(Number(playlist.id)).filter((item) => {
          const row = item as { library_id: number };
          return canAccessLibrary(req.zyUser!, row.library_id);
        }),
      })),
    };
  });

  app.post('/api/user/music-playlists', { preHandler: requireAuth }, async (req, reply) => {
    const body = (req.body || {}) as { name?: string; description?: string };
    const name = String(body.name || '').trim().slice(0, 100);
    if (!name) return reply.code(400).send({ error: 'El nombre de la lista es obligatorio' });
    try {
      const result = db.prepare('INSERT INTO UserMusicPlaylists (user_id, name, description) VALUES (?, ?, ?)').run(
        req.zyUser!.id, name, String(body.description || '').slice(0, 500)
      );
      return { playlist: db.prepare('SELECT id, name, description, created_at, updated_at FROM UserMusicPlaylists WHERE id = ?').get(Number(result.lastInsertRowid)) };
    } catch {
      return reply.code(409).send({ error: 'Ya tienes una lista con ese nombre' });
    }
  });

  app.patch('/api/user/music-playlists/:id', { preHandler: requireAuth }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body || {}) as { name?: string; description?: string };
    const current = db.prepare('SELECT id FROM UserMusicPlaylists WHERE id = ? AND user_id = ?').get(id, req.zyUser!.id);
    if (!current) return reply.code(404).send({ error: 'Lista no encontrada' });
    if (body.name !== undefined && !String(body.name).trim()) return reply.code(400).send({ error: 'El nombre no puede quedar vacío' });
    try {
      db.prepare("UPDATE UserMusicPlaylists SET name = COALESCE(?, name), description = COALESCE(?, description), updated_at = datetime('now') WHERE id = ?")
        .run(body.name !== undefined ? String(body.name).trim().slice(0, 100) : null, body.description !== undefined ? String(body.description).slice(0, 500) : null, id);
      return { playlist: db.prepare('SELECT id, name, description, created_at, updated_at FROM UserMusicPlaylists WHERE id = ?').get(id) };
    } catch {
      return reply.code(409).send({ error: 'Ya existe otra lista con ese nombre' });
    }
  });

  app.delete('/api/user/music-playlists/:id', { preHandler: requireAuth }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const result = db.prepare('DELETE FROM UserMusicPlaylists WHERE id = ? AND user_id = ?').run(id, req.zyUser!.id);
    if (Number(result.changes) === 0) return reply.code(404).send({ error: 'Lista no encontrada' });
    return { ok: true };
  });

  app.post('/api/user/music-playlists/:id/items', { preHandler: requireAuth }, async (req, reply) => {
    const playlistId = Number((req.params as { id: string }).id);
    const body = (req.body || {}) as { mediaFileId?: number };
    const mediaId = Number(body.mediaFileId);
    const playlist = db.prepare('SELECT id FROM UserMusicPlaylists WHERE id = ? AND user_id = ?').get(playlistId, req.zyUser!.id);
    const media = db.prepare("SELECT id, library_id FROM MediaFiles WHERE id = ? AND media_type = 'music' AND is_missing = 0").get(mediaId) as { id: number; library_id: number } | undefined;
    if (!playlist) return reply.code(404).send({ error: 'Lista no encontrada' });
    if (!media || !canAccessLibrary(req.zyUser!, media.library_id)) return reply.code(404).send({ error: 'Canción no disponible' });
    const row = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next_position FROM UserMusicPlaylistItems WHERE playlist_id = ?').get(playlistId) as { next_position: number };
    db.prepare('INSERT OR IGNORE INTO UserMusicPlaylistItems (playlist_id, media_file_id, position) VALUES (?, ?, ?)').run(playlistId, mediaId, row.next_position);
    db.prepare("UPDATE UserMusicPlaylists SET updated_at = datetime('now') WHERE id = ?").run(playlistId);
    return { ok: true };
  });

  app.delete('/api/user/music-playlists/:id/items/:mediaFileId', { preHandler: requireAuth }, async (req, reply) => {
    const params = req.params as { id: string; mediaFileId: string };
    const playlistId = Number(params.id);
    const mediaId = Number(params.mediaFileId);
    const playlist = db.prepare('SELECT id FROM UserMusicPlaylists WHERE id = ? AND user_id = ?').get(playlistId, req.zyUser!.id);
    if (!playlist) return reply.code(404).send({ error: 'Lista no encontrada' });
    db.prepare('DELETE FROM UserMusicPlaylistItems WHERE playlist_id = ? AND media_file_id = ?').run(playlistId, mediaId);
    return { ok: true };
  });

  app.patch('/api/user/music-playlists/:id/items/order', { preHandler: requireAuth }, async (req, reply) => {
    const playlistId = Number((req.params as { id: string }).id);
    const body = (req.body || {}) as { mediaFileIds?: number[] };
    const playlist = db.prepare('SELECT id FROM UserMusicPlaylists WHERE id = ? AND user_id = ?').get(playlistId, req.zyUser!.id);
    if (!playlist) return reply.code(404).send({ error: 'Lista no encontrada' });
    const ids = Array.isArray(body.mediaFileIds) ? body.mediaFileIds.map(Number) : [];
    const existing = db.prepare('SELECT media_file_id FROM UserMusicPlaylistItems WHERE playlist_id = ?').all(playlistId) as Array<{ media_file_id: number }>;
    const valid = new Set(existing.map((row) => row.media_file_id));
    if (ids.length !== valid.size || ids.some((id) => !valid.has(id)) || new Set(ids).size !== ids.length) {
      return reply.code(400).send({ error: 'El orden debe incluir exactamente todas las canciones de la lista' });
    }
    const update = db.prepare('UPDATE UserMusicPlaylistItems SET position = ? WHERE playlist_id = ? AND media_file_id = ?');
    ids.forEach((id, index) => update.run(index, playlistId, id));
    return { ok: true };
  });

  // Personal listening/viewing history reuses PlaybackHistory and is scoped to each signed-in user.
  app.get('/api/user/music-history', { preHandler: requireAuth }, async (req) => {
    const query = req.query as { type?: string; limit?: string };
    const mediaType = query.type === 'video' ? 'video' : 'music';
    const requestedLimit = Number(query.limit);
    const limit = Number.isFinite(requestedLimit) ? Math.min(100, Math.max(1, Math.floor(requestedLimit))) : 40;
    const libraries = db.prepare('SELECT id FROM Libraries').all() as Array<{ id: number }>;
    const allowedIds = libraries.map((row) => row.id).filter((id) => canAccessLibrary(req.zyUser!, id));
    if (allowedIds.length === 0) return { items: [] };
    const placeholders = allowedIds.map(() => '?').join(',');
    const eligibleVideo = mediaType === 'video' ? ' AND ' + musicVideoEligibilitySql('m') : '';
    const rows = db.prepare(
      `SELECT m.id, m.library_id, m.file_name, m.relative_path, m.media_type, m.extension,
              m.size_bytes, m.duration_sec, m.thumbnail_path, m.metadata_json, m.music_video_type,
              m.created_at, h.position_sec, h.duration_sec AS history_duration_sec,
              h.completed, h.last_played_at,
              COALESCE((SELECT json_group_array(g.name) FROM MediaGenreAssignments a
                        JOIN MusicVideoGenres g ON g.id = a.genre_id
                        WHERE a.media_file_id = m.id), '[]') AS genres_json,
              (SELECT 1 FROM Favorites f
               WHERE f.user_id = h.user_id AND f.target_type = 'media' AND f.target_id = m.id) AS is_favorite
       FROM PlaybackHistory h
       JOIN MediaFiles m ON m.id = h.media_file_id
       WHERE h.user_id = ? AND m.media_type = ? AND m.is_missing = 0
         AND m.library_id IN (${placeholders})${eligibleVideo}
       ORDER BY h.last_played_at DESC, h.id DESC
       LIMIT ?`
    ).all(req.zyUser!.id, mediaType, ...allowedIds, limit);
    return { items: rows };
  });

  app.get('/api/catalog/media', { preHandler: requireAuth }, async (req) => {
    const user = req.zyUser!;
    const q = (req.query as { type?: string; libraryId?: string; q?: string; page?: string; limit?: string; musicVideos?: string });
    const requestedLimit = Number(q.limit);
    const limit = Number.isFinite(requestedLimit) ? Math.min(200, Math.max(1, Math.floor(requestedLimit))) : 60;
    const requestedPage = Number(q.page);
    const page = Number.isFinite(requestedPage) ? Math.max(1, Math.floor(requestedPage)) : 1;
    const offset = (page - 1) * limit;
    const search = (q.q || '').trim().toLocaleLowerCase();

    // Apply permissions and filters in SQLite before pagination. The former
    // implementation loaded every MediaFiles row, filtered in JavaScript and
    // only then sliced 200 results, which made each page expensive at scale.
    const allLibraries = db.prepare('SELECT id FROM Libraries').all() as Array<{ id: number }>;
    const allowedIds = allLibraries
      .map((library) => library.id)
      .filter((libraryId) => canAccessLibrary(user, libraryId));
    if (allowedIds.length === 0) return { total: 0, items: [] };

    const placeholders = allowedIds.map(() => '?').join(',');
    const where: string[] = [
      'm.is_missing = 0',
      `m.library_id IN (${placeholders})`,
    ];
    const whereParams: Array<string | number> = [...allowedIds];

    if (q.type && q.type !== 'all') {
      where.push('m.media_type = ?');
      whereParams.push(q.type);
    }
    if (q.type === 'video' && q.musicVideos === '1') {
      where.push(musicVideoEligibilitySql('m'));
    }

    if (q.libraryId) {
      const libraryId = Number(q.libraryId);
      if (!Number.isSafeInteger(libraryId) || !allowedIds.includes(libraryId)) {
        return { total: 0, items: [] };
      }
      where.push('m.library_id = ?');
      whereParams.push(libraryId);
    }

    if (search) {
      const like = '%' + search.replace(/[\\%_]/g, '\\$&') + '%';
      where.push(`(
        LOWER(m.file_name) LIKE ? ESCAPE '\\'
        OR LOWER(COALESCE(mv.title, '')) LIKE ? ESCAPE '\\'
        OR LOWER(COALESCE(sr.title, '')) LIKE ? ESCAPE '\\'
        OR LOWER(COALESCE(ep.title, '')) LIKE ? ESCAPE '\\'
        OR LOWER(COALESCE(m.metadata_json, '')) LIKE ? ESCAPE '\\'
        OR EXISTS (
          SELECT 1 FROM MediaGenreAssignments ga JOIN MusicVideoGenres gg ON gg.id = ga.genre_id
          WHERE ga.media_file_id = m.id AND LOWER(gg.name) LIKE ? ESCAPE '\\'
        )
      )`);
      whereParams.push(like, like, like, like, like, like);
    }

    const from = `FROM MediaFiles m
      JOIN Libraries l ON l.id = m.library_id
      LEFT JOIN Movies mv ON mv.media_file_id = m.id
      LEFT JOIN Episodes ep ON ep.media_file_id = m.id
      LEFT JOIN Series sr ON sr.id = ep.series_id
      WHERE ${where.join(' AND ')}`;

    const totalRow = db.prepare('SELECT COUNT(*) AS total ' + from).get(...whereParams) as { total: number };
    const items = db
      .prepare(
        `SELECT m.*, l.name as library_name, l.category as library_category,
                COALESCE((SELECT json_group_array(g.name) FROM MediaGenreAssignments a
                  JOIN MusicVideoGenres g ON g.id = a.genre_id WHERE a.media_file_id = m.id), '[]') AS genres_json,
                COALESCE(
                  (SELECT ml.video_media_id FROM MusicVideoLinks ml
                   JOIN MediaFiles linked ON linked.id = ml.video_media_id
                   WHERE ml.song_media_id = m.id AND linked.is_missing = 0
                     AND linked.library_id IN (${placeholders})
                     AND (ml.source = 'manual' OR ${musicVideoEligibilitySql('linked')})),
                  (SELECT ml.song_media_id FROM MusicVideoLinks ml
                   JOIN MediaFiles linked ON linked.id = ml.song_media_id
                   WHERE ml.video_media_id = m.id AND linked.media_type = 'music'
                     AND linked.is_missing = 0 AND linked.library_id IN (${placeholders})
                     AND (ml.source = 'manual' OR ${musicVideoEligibilitySql('m')}))
                ) AS linked_media_file_id,
                mv.title as movie_title, mv.overview as movie_overview, mv.year as movie_year,
                ep.title as episode_title, ep.season_number, ep.episode_number, sr.title as series_title,
                (SELECT position_sec FROM PlaybackHistory h WHERE h.user_id = ? AND h.media_file_id = m.id ORDER BY h.last_played_at DESC LIMIT 1) as position_sec,
                (SELECT 1 FROM Favorites f WHERE f.user_id = ? AND f.target_type = 'media' AND f.target_id = m.id) as is_favorite,
                (SELECT 1 FROM MyList ml WHERE ml.user_id = ? AND ml.target_type = 'media' AND ml.target_id = m.id) as in_my_list
         ${from}
         ORDER BY m.created_at DESC, m.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...allowedIds, ...allowedIds, user.id, user.id, user.id, ...whereParams, limit, offset);

    return { total: Number(totalRow.total) || 0, items };
  });

  app.get('/api/catalog/media/:id', { preHandler: requireAuth }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const check = assertMediaFileAccessible(req.zyUser!, id);
    if (!check.ok) return reply.code(check.code).send({ error: check.error });

    const movie = db.prepare('SELECT * FROM Movies WHERE media_file_id = ?').get(id);
    const episode = db
      .prepare(
        `SELECT ep.*, sr.title as series_title
         FROM Episodes ep JOIN Series sr ON sr.id = ep.series_id
         WHERE ep.media_file_id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;

    let nextEpisode: Record<string, unknown> | null = null;
    let prevEpisode: Record<string, unknown> | null = null;
    if (episode) {
      const siblingEpisodes = db
        .prepare(
          `SELECT ep.id, ep.media_file_id, ep.season_number, ep.episode_number, ep.title, m.thumbnail_path
           FROM Episodes ep
           JOIN MediaFiles m ON m.id = ep.media_file_id
           WHERE ep.series_id = ? AND m.is_missing = 0
           ORDER BY ep.season_number ASC, ep.episode_number ASC`
        )
        .all(Number(episode.series_id)) as Array<Record<string, unknown>>;
      const idx = siblingEpisodes.findIndex((e) => Number(e.media_file_id) === id);
      if (idx > 0) prevEpisode = siblingEpisodes[idx - 1];
      if (idx >= 0 && idx < siblingEpisodes.length - 1) nextEpisode = siblingEpisodes[idx + 1];
    }

    const history = db
      .prepare('SELECT position_sec, duration_sec, completed FROM PlaybackHistory WHERE user_id = ? AND media_file_id = ? ORDER BY last_played_at DESC LIMIT 1')
      .get(req.zyUser!.id, id);

    const fav = db
      .prepare("SELECT 1 FROM Favorites WHERE user_id = ? AND ((target_type = 'media' AND target_id = ?) OR (target_type = 'movie' AND target_id = (SELECT id FROM Movies WHERE media_file_id = ?)))")
      .get(req.zyUser!.id, id, id);
    const myList = db
      .prepare("SELECT 1 FROM MyList WHERE user_id = ? AND target_type = 'media' AND target_id = ?")
      .get(req.zyUser!.id, id);

    const nativePlayable = isBrowserNativelyCompatible(
      String(check.media.extension),
      String(check.media.video_codec),
      String(check.media.audio_codec)
    );
    const linkedMedia = db.prepare(
      `SELECT CASE WHEN song_media_id = ? THEN video_media_id ELSE song_media_id END AS media_file_id,
              CASE WHEN song_media_id = ? THEN 'video' ELSE 'music' END AS linked_kind,
              source
       FROM MusicVideoLinks WHERE song_media_id = ? OR video_media_id = ?`
    ).get(id, id, id, id) as { media_file_id: number; linked_kind: string; source: string } | undefined;
    const videoIdToValidate = linkedMedia?.linked_kind === 'video'
      ? linkedMedia.media_file_id
      : check.media.media_type === 'video' ? id : null;
    const linkedVideoEligible = !videoIdToValidate || linkedMedia?.source === 'manual' ||
      Boolean(db.prepare(`SELECT ${musicVideoEligibilitySql('linked')} AS eligible
                          FROM MediaFiles linked WHERE linked.id = ?`).get(videoIdToValidate)?.eligible);
    const linkedMediaFileId = linkedMedia && linkedVideoEligible &&
      assertMediaFileAccessible(req.zyUser!, Number(linkedMedia.media_file_id)).ok
      ? Number(linkedMedia.media_file_id)
      : null;

    return {
      media: check.media,
      linkedMediaFileId,
      movie,
      episode,
      nextEpisode,
      prevEpisode,
      history,
      isFavorite: Boolean(fav),
      inMyList: Boolean(myList),
      nativePlayable,
      preferredSubtitleLanguage: String(req.zyUser!.preferences.preferredSubtitleLanguage || 'es'),
    };
  });

  app.get('/api/user/favorites', { preHandler: requireAuth }, async (req) => {
    const user = req.zyUser!;
    const favoriteRows = db.prepare(
      `SELECT f.target_type, f.target_id, f.created_at,
              COALESCE(m.id, movieFile.id) as id,
              COALESCE(m.id, movieFile.id) as media_file_id,
              COALESCE(m.library_id, movieFile.library_id) as library_id,
              COALESCE(m.file_name, movieFile.file_name) as file_name,
              COALESCE(m.relative_path, movieFile.relative_path) as relative_path,
              COALESCE(m.media_type, movieFile.media_type) as media_type,
              COALESCE(m.extension, movieFile.extension) as extension,
              COALESCE(m.size_bytes, movieFile.size_bytes) as size_bytes,
              COALESCE(m.duration_sec, movieFile.duration_sec) as duration_sec,
              COALESCE(m.thumbnail_path, movieFile.thumbnail_path) as thumbnail_path,
              COALESCE(m.metadata_json, movieFile.metadata_json) as metadata_json,
              COALESCE(m.width, movieFile.width) as width,
              COALESCE(m.height, movieFile.height) as height,
              COALESCE(m.audio_codec, movieFile.audio_codec) as audio_codec,
              COALESCE(m.video_codec, movieFile.video_codec) as video_codec,
              COALESCE(m.is_missing, movieFile.is_missing) as is_missing,
              mv.title as movie_title, mv.overview as movie_overview, mv.year as movie_year,
              ep.title as episode_title, ep.season_number, ep.episode_number, sr.title as series_title
       FROM Favorites f
       LEFT JOIN MediaFiles m ON f.target_type = 'media' AND m.id = f.target_id
       LEFT JOIN Movies directMovie ON f.target_type = 'movie' AND directMovie.id = f.target_id
       LEFT JOIN MediaFiles movieFile ON movieFile.id = directMovie.media_file_id
       LEFT JOIN Movies mv ON mv.media_file_id = COALESCE(m.id, movieFile.id)
       LEFT JOIN Episodes ep ON ep.media_file_id = COALESCE(m.id, movieFile.id)
       LEFT JOIN Series sr ON sr.id = ep.series_id
       WHERE f.user_id = ? AND f.target_type IN ('media', 'movie')
       ORDER BY f.created_at DESC`
    ).all(user.id) as Array<Record<string, unknown>>;
    const seenFavoriteMediaIds = new Set<number>();
    const mediaFavorites = favoriteRows.filter((row) => {
      const mediaId = Number(row.media_file_id);
      if (!mediaId || Number(row.is_missing) !== 0 || Number(row.library_id) <= 0) return false;
      if (!canAccessLibrary(user, Number(row.library_id)) || seenFavoriteMediaIds.has(mediaId)) return false;
      seenFavoriteMediaIds.add(mediaId);
      return true;
    });

    const seriesFavorites = (db.prepare(
      `SELECT s.*,
              (SELECT COUNT(*) FROM Episodes ep JOIN MediaFiles m ON m.id = ep.media_file_id WHERE ep.series_id = s.id AND m.is_missing = 0) as episode_count,
              (SELECT ep.media_file_id FROM Episodes ep JOIN MediaFiles m ON m.id = ep.media_file_id
               WHERE ep.series_id = s.id AND m.is_missing = 0 ORDER BY ep.season_number, ep.episode_number LIMIT 1) as first_media_file_id,
              (SELECT m.thumbnail_path FROM Episodes ep JOIN MediaFiles m ON m.id = ep.media_file_id
               WHERE ep.series_id = s.id AND m.is_missing = 0 ORDER BY ep.season_number, ep.episode_number LIMIT 1) as thumbnail_path
       FROM Favorites f JOIN Series s ON f.target_type = 'series' AND s.id = f.target_id
       WHERE f.user_id = ? ORDER BY f.created_at DESC`
    ).all(user.id) as Array<Record<string, unknown>>)
      .filter((row) => canAccessLibrary(user, Number(row.library_id)));

    const favoriteAlbums = db.prepare(
      'SELECT id, album_key, album_title, artist_name, created_at FROM FavoriteMusicAlbums WHERE user_id = ? ORDER BY created_at DESC'
    ).all(user.id) as Array<{ id: number; album_key: string; album_title: string; artist_name: string; created_at: string }>;

    const favoriteAlbumTracks = db.prepare(
      `SELECT fat.favorite_album_id, m.id, m.library_id, m.file_name, m.relative_path, m.media_type, m.extension,
              m.size_bytes, m.duration_sec, m.thumbnail_path, m.metadata_json, m.created_at
       FROM FavoriteMusicAlbumTracks fat
       JOIN MediaFiles m ON m.id = fat.media_file_id
       WHERE m.media_type = 'music' AND m.is_missing = 0
       ORDER BY m.created_at DESC`
    ).all() as Array<Record<string, unknown>>;

    const albums = favoriteAlbums.map((album) => ({
      album_key: album.album_key,
      title: album.album_title,
      artist: album.artist_name,
      created_at: album.created_at,
      tracks: favoriteAlbumTracks
        .filter((track) => Number(track.favorite_album_id) === album.id && canAccessLibrary(user, Number(track.library_id)))
        .map(({ favorite_album_id: _favoriteAlbumId, ...track }) => track),
    })).filter((album) => album.tracks.length > 0);

    return {
      videos: mediaFavorites.filter((row) => String(row.media_type) !== 'music'),
      music: mediaFavorites.filter((row) => String(row.media_type) === 'music'),
      series: seriesFavorites,
      albums,
    };
  });

  app.post('/api/user/favorites', { preHandler: requireAuth }, async (req, reply) => {
    const body = (req.body || {}) as { targetType?: string; targetId?: number };
    const targetType = String(body.targetType || '');
    const targetId = Number(body.targetId);
    if (!Number.isSafeInteger(targetId) || targetId <= 0 || !['media', 'movie', 'series'].includes(targetType)) {
      return reply.code(400).send({ error: 'Tipo o identificador de favorito inválido' });
    }

    let libraryId: number | undefined;
    if (targetType === 'media') {
      const target = db.prepare('SELECT library_id, media_type, is_missing FROM MediaFiles WHERE id = ?').get(targetId) as
        | { library_id: number; media_type: string; is_missing: number } | undefined;
      if (!target || target.is_missing !== 0) return reply.code(404).send({ error: 'Contenido multimedia no encontrado' });
      libraryId = target.library_id;
    } else if (targetType === 'movie') {
      const target = db.prepare('SELECT m.library_id FROM Movies mv JOIN MediaFiles m ON m.id = mv.media_file_id WHERE mv.id = ? AND m.is_missing = 0').get(targetId) as
        | { library_id: number } | undefined;
      if (!target) return reply.code(404).send({ error: 'Película no encontrada' });
      libraryId = target.library_id;
    } else {
      const target = db.prepare('SELECT library_id FROM Series WHERE id = ?').get(targetId) as { library_id: number } | undefined;
      if (!target) return reply.code(404).send({ error: 'Serie no encontrada' });
      libraryId = target.library_id;
    }
    if (libraryId !== undefined && !canAccessLibrary(req.zyUser!, libraryId)) {
      return reply.code(403).send({ error: 'No tienes acceso a este contenido' });
    }

    const existing = db.prepare(
      'SELECT id FROM Favorites WHERE user_id = ? AND target_type = ? AND target_id = ?'
    ).get(req.zyUser!.id, targetType, targetId) as { id: number } | undefined;
    const legacyMovieFavorite = targetType === 'media'
      ? db.prepare(
          "SELECT f.id FROM Favorites f JOIN Movies mv ON f.target_type = 'movie' AND mv.id = f.target_id WHERE f.user_id = ? AND mv.media_file_id = ?"
        ).get(req.zyUser!.id, targetId) as { id: number } | undefined
      : undefined;
    if (existing || legacyMovieFavorite) {
      if (existing) db.prepare('DELETE FROM Favorites WHERE id = ?').run(existing.id);
      if (legacyMovieFavorite) db.prepare('DELETE FROM Favorites WHERE id = ?').run(legacyMovieFavorite.id);
      return { active: false };
    }
    db.prepare('INSERT OR IGNORE INTO Favorites (user_id, target_type, target_id) VALUES (?, ?, ?)')
      .run(req.zyUser!.id, targetType, targetId);
    return { active: true };
  });

  app.post('/api/user/favorite-albums', { preHandler: requireAuth }, async (req, reply) => {
    const body = (req.body || {}) as { albumKey?: string; title?: string; artist?: string };
    const albumKey = String(body.albumKey || '').trim();
    const title = String(body.title || '').trim().slice(0, 240);
    const artist = String(body.artist || '').trim().slice(0, 240);
    if (!albumKey || albumKey.length > 512 || !title) {
      return reply.code(400).send({ error: 'Datos del álbum favorito inválidos' });
    }
    const user = req.zyUser!;
    const existing = db.prepare('SELECT id FROM FavoriteMusicAlbums WHERE user_id = ? AND album_key = ?')
      .get(user.id, albumKey) as { id: number } | undefined;
    if (existing) {
      db.prepare('DELETE FROM FavoriteMusicAlbums WHERE id = ?').run(existing.id);
      return { active: false };
    }
    const tracks = (db.prepare(
      `SELECT m.id, m.library_id, m.file_name, m.relative_path, m.metadata_json
       FROM MediaFiles m WHERE m.media_type = 'music' AND m.is_missing = 0`
    ).all() as Array<Record<string, unknown>>)
      .filter((row) => canAccessLibrary(user, Number(row.library_id)))
      .filter((row) => getMusicAlbumKey({
        relative_path: String(row.relative_path || ''),
        file_name: String(row.file_name || ''),
        metadata_json: String(row.metadata_json || '{}'),
      }).key === albumKey);
    if (tracks.length === 0) return reply.code(404).send({ error: 'No se encontró música accesible en ese álbum' });

    db.prepare(
      'INSERT OR IGNORE INTO FavoriteMusicAlbums (user_id, album_key, album_title, artist_name) VALUES (?, ?, ?, ?)'
    ).run(user.id, albumKey, title, artist);
    const favoriteAlbum = db.prepare('SELECT id FROM FavoriteMusicAlbums WHERE user_id = ? AND album_key = ?')
      .get(user.id, albumKey) as { id: number };
    const memberInsert = db.prepare('INSERT OR IGNORE INTO FavoriteMusicAlbumTracks (favorite_album_id, media_file_id) VALUES (?, ?)');
    for (const row of tracks) {
      memberInsert.run(favoriteAlbum.id, Number(row.id));
    }
    return { active: true, favoriteAlbumId: favoriteAlbum.id };
  });

  app.post('/api/user/mylist', { preHandler: requireAuth }, async (req) => {
    const body = (req.body || {}) as { targetType: string; targetId: number };
    const existing = db
      .prepare('SELECT id FROM MyList WHERE user_id = ? AND target_type = ? AND target_id = ?')
      .get(req.zyUser!.id, body.targetType, body.targetId) as { id: number } | undefined;

    if (existing) {
      db.prepare('DELETE FROM MyList WHERE id = ?').run(existing.id);
      return { active: false };
    }
    db.prepare('INSERT INTO MyList (user_id, target_type, target_id) VALUES (?, ?, ?)').run(
      req.zyUser!.id,
      body.targetType,
      body.targetId
    );
    return { active: true };
  });

  app.post('/api/playback/progress', { preHandler: requireAuth }, async (req) => {
    const user = req.zyUser!;
    const body = (req.body || {}) as {
      mediaFileId?: number;
      channelId?: number;
      positionSec?: number;
      durationSec?: number;
      completed?: boolean;
      title?: string;
      mode?: string;
    };

    if (body.mediaFileId) {
      const existing = db
        .prepare('SELECT id FROM PlaybackHistory WHERE user_id = ? AND media_file_id = ?')
        .get(user.id, body.mediaFileId) as { id: number } | undefined;

      const isCompleted =
        body.completed ||
        (body.durationSec && body.durationSec > 10 && (body.positionSec || 0) / body.durationSec > 0.92);

      if (existing) {
        db.prepare(
          `UPDATE PlaybackHistory
           SET position_sec = ?, duration_sec = ?, completed = ?, last_played_at = datetime('now')
           WHERE id = ?`
        ).run(body.positionSec || 0, body.durationSec || 0, isCompleted ? 1 : 0, existing.id);
      } else {
        db.prepare(
          `INSERT INTO PlaybackHistory (user_id, media_file_id, position_sec, duration_sec, completed)
           VALUES (?, ?, ?, ?, ?)`
        ).run(user.id, body.mediaFileId, body.positionSec || 0, body.durationSec || 0, isCompleted ? 1 : 0);

        db.prepare('UPDATE MediaFiles SET play_count = play_count + 1 WHERE id = ?').run(body.mediaFileId);
        db.prepare('UPDATE Movies SET play_count = play_count + 1 WHERE media_file_id = ?').run(body.mediaFileId);
        db.prepare('UPDATE Episodes SET play_count = play_count + 1 WHERE media_file_id = ?').run(body.mediaFileId);
      }

      registerPlaybackHeartbeat({
        sessionId: user.sessionId,
        userId: user.id,
        username: user.username,
        itemType: 'media',
        itemId: body.mediaFileId,
        title: body.title || `Media #${body.mediaFileId}`,
        mode: body.mode || 'Direct Play',
      });
    } else if (body.channelId) {
      const existingCh = db
        .prepare('SELECT id FROM PlaybackHistory WHERE user_id = ? AND channel_id = ?')
        .get(user.id, body.channelId) as { id: number } | undefined;

      if (existingCh) {
        db.prepare("UPDATE PlaybackHistory SET last_played_at = datetime('now') WHERE id = ?").run(existingCh.id);
      } else {
        db.prepare('INSERT INTO PlaybackHistory (user_id, channel_id) VALUES (?, ?)').run(
          user.id,
          body.channelId
        );
      }
      db.prepare("UPDATE TVChannels SET play_count = play_count + 1, last_played_at = datetime('now') WHERE id = ?").run(
        body.channelId
      );

      registerPlaybackHeartbeat({
        sessionId: user.sessionId,
        userId: user.id,
        username: user.username,
        itemType: 'livetv',
        itemId: body.channelId,
        title: body.title || `Canal #${body.channelId}`,
        mode: body.mode || 'HLS Live',
      });
    }

    return { ok: true };
  });

  app.post('/api/playback/stop', { preHandler: requireAuth }, async (req) => {
    const body = (req.body || {}) as { itemType?: string; itemId?: number };
    clearPlaybackHeartbeat(req.zyUser!.sessionId, body.itemType, body.itemId);
    return { ok: true };
  });

  // ==================== STREAMING, SUBTITLES & TRANSCODING ====================
  app.get('/api/stream/:mediaId', async (req, reply) => {
    const user = authenticateRequest(req, true);
    if (!user) return reply.code(401).send({ error: 'Token de streaming inválido o expirado' });

    const mediaId = Number((req.params as { mediaId: string }).mediaId);
    const check = assertMediaFileAccessible(user, mediaId);
    if (!check.ok) return reply.code(check.code).send({ error: check.error });

    const q = (req.query || {}) as { mode?: string; quality?: string; start?: string };
    const filePath = String(check.media.file_path);
    const mimeType = String(check.media.mime_type || getMimeTypeForExt(String(check.media.extension)));

    if (q.mode === 'transcode' || q.mode === 'direct_stream') {
      return streamTranscodedMedia(db, reply, {
        mediaId,
        title: String(check.media.file_name),
        filePath,
        quality: q.quality || '720p',
        startSec: Number(q.start || 0) || 0,
        mode: q.mode,
        mediaType: String(check.media.media_type || ''),
      });
    }

    return streamFileWithRange(req, reply, filePath, mimeType);
  });

  app.get('/api/media/:mediaId/subtitles/:subIndex', async (req, reply) => {
    const user = authenticateRequest(req, true);
    if (!user) return reply.code(401).send({ error: 'No autorizado' });

    const params = req.params as { mediaId: string; subIndex: string };
    const mediaId = Number(params.mediaId);
    const subIndex = Number(params.subIndex);

    const check = assertMediaFileAccessible(user, mediaId);
    if (!check.ok) return reply.code(check.code).send({ error: check.error });

    const subs = JSON.parse(String(check.media.subtitles_json || '[]')) as Array<{ path: string }>;
    const sub = subs[subIndex];
    if (!sub || !isPathInsideAnyDirectory(sub.path, getAuthorizedLibraryDirs()) || !fs.existsSync(sub.path)) {
      return reply.code(404).send({ error: 'Subtítulo no encontrado' });
    }

    try {
      const vtt = await convertSubtitleFileToVtt(sub.path);
      reply.header('Content-Type', 'text/vtt; charset=utf-8');
      reply.header('Cache-Control', 'private, max-age=3600');
      return reply.send(vtt);
    } catch (error) {
      return reply.code(422).send({
        error: error instanceof Error ? error.message : 'No se pudo convertir el subtítulo',
      });
    }
  });

  app.get('/api/thumbnails/:mediaId', async (req, reply) => {
    const user = authenticateRequest(req, true);
    if (!user) return reply.code(401).send({ error: 'No autorizado' });

    const mediaId = Number((req.params as { mediaId: string }).mediaId);
    const check = assertMediaFileAccessible(user, mediaId);
    if (!check.ok) return reply.code(check.code).send({ error: check.error });

    let thumbPath = String(check.media.thumbnail_path || '');
    const thumbsDir = getThumbnailsDir();

    // Repair stale/missing artwork lazily instead of leaving an empty poster
    // until the user manually rescans the entire library.
    if (!thumbPath || !isPathInsideDirectory(thumbPath, thumbsDir) || !fs.existsSync(thumbPath)) {
      const mediaType = String(check.media.media_type || '');
      const filePath = String(check.media.file_path || '');
      const duration = Number(check.media.duration_sec || 0);
      if (!filePath || !fs.existsSync(filePath)) {
        return reply.code(404).send({ error: 'Archivo multimedia no disponible para generar la miniatura' });
      }
      const generated = await generateThumbnailForMedia(mediaId, filePath, mediaType, duration);
      if (!generated || !fs.existsSync(generated)) {
        return reply.code(404).send({ error: 'No se pudo generar la miniatura. Comprueba que FFmpeg esté instalado y disponible.' });
      }
      thumbPath = generated;
      db.prepare('UPDATE MediaFiles SET thumbnail_path = ? WHERE id = ?').run(thumbPath, mediaId);
      db.prepare("UPDATE Movies SET poster_path = ? WHERE media_file_id = ? AND (poster_path IS NULL OR poster_path = '')").run(thumbPath, mediaId);
      db.prepare("UPDATE Episodes SET still_path = ? WHERE media_file_id = ? AND (still_path IS NULL OR still_path = '')").run(thumbPath, mediaId);
    }

    reply.header('Content-Type', 'image/jpeg');
    reply.header('Cache-Control', 'private, max-age=86400');
    return reply.send(fs.createReadStream(thumbPath));
  });

  app.get('/api/transcoding/status', { preHandler: requireAdmin }, async () => {
    const caps = await detectFfmpegCapabilities();
    return {
      capabilities: caps,
      status: getTranscodeStatus(),
    };
  });

  app.delete('/api/transcoding/jobs/:jobId', { preHandler: requireAdmin }, async (req) => {
    const jobId = (req.params as { jobId: string }).jobId;
    return { stopped: stopTranscodeJob(jobId) };
  });

  // ==================== ZY LIVE TV ====================
  app.get('/api/livetv/playlists', { preHandler: requireAdmin }, async () => {
    const playlists = db
      .prepare('SELECT id, name, source_type, source_url, is_active, channel_count, last_updated_at, last_error, created_at FROM Playlists ORDER BY id DESC')
      .all();
    return { playlists };
  });

  app.post('/api/livetv/playlists', { preHandler: requireAdmin }, async (req, reply) => {
    const body = (req.body || {}) as {
      name?: string;
      sourceType?: 'url_m3u' | 'url_m3u8' | 'file_m3u' | 'file_m3u8' | 'pasted';
      sourceUrl?: string;
      rawContent?: string;
    };
    try {
      const created = await createOrImportPlaylist(db, {
        name: body.name || '',
        sourceType: body.sourceType || 'pasted',
        sourceUrl: body.sourceUrl,
        rawContent: body.rawContent,
      });
      logActivity(
        db,
        req.zyUser!.id,
        'playlist_imported',
        'livetv',
        `Lista '${created.name}' importada (${created.channelCount} canales)`,
        req.ip
      );
      return { playlist: created };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Error al importar lista' });
    }
  });

  app.patch('/api/livetv/playlists/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body || {}) as { name?: string; isActive?: boolean; sourceUrl?: string };
    const existing = db.prepare('SELECT id FROM Playlists WHERE id = ?').get(id);
    if (!existing) return reply.code(404).send({ error: 'Lista no encontrada' });

    if (body.name?.trim()) db.prepare('UPDATE Playlists SET name = ? WHERE id = ?').run(body.name.trim(), id);
    if (body.sourceUrl !== undefined) db.prepare('UPDATE Playlists SET source_url = ? WHERE id = ?').run(body.sourceUrl.trim(), id);
    if (body.isActive !== undefined) db.prepare('UPDATE Playlists SET is_active = ? WHERE id = ?').run(body.isActive ? 1 : 0, id);

    return { playlist: db.prepare('SELECT id, name, source_type, source_url, is_active, channel_count, last_updated_at, last_error FROM Playlists WHERE id = ?').get(id) };
  });

  app.post('/api/livetv/playlists/:id/refresh', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    try {
      const updated = await refreshPlaylist(db, id);
      return { playlist: updated };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Error al actualizar lista' });
    }
  });

  app.delete('/api/livetv/playlists/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const existing = db.prepare('SELECT name FROM Playlists WHERE id = ?').get(id) as { name: string } | undefined;
    if (!existing) return reply.code(404).send({ error: 'Lista no encontrada' });
    db.prepare('DELETE FROM Playlists WHERE id = ?').run(id);
    logActivity(db, req.zyUser!.id, 'playlist_deleted', 'livetv', `Lista '${existing.name}' eliminada`, req.ip);
    return { ok: true };
  });

  app.get('/api/livetv/categories', { preHandler: requireAuth }, async () => {
    const categories = db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM TVChannels ch JOIN Playlists p ON p.id = ch.playlist_id
                 WHERE ch.category_id = c.id AND ch.is_published = 1 AND ch.is_active = 1 AND p.is_active = 1) as channel_count
         FROM TVCategories c
         ORDER BY c.sort_order ASC, c.name ASC`
      )
      .all();
    return { categories };
  });

  app.post('/api/livetv/categories', { preHandler: requireAdmin }, async (req, reply) => {
    const body = (req.body || {}) as { name?: string };
    const name = (body.name || '').trim();
    if (!name) return reply.code(400).send({ error: 'Nombre de categoría obligatorio' });
    const slug = name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-');
    try {
      const res = db
        .prepare('INSERT INTO TVCategories (name, slug, sort_order, is_custom) VALUES (?, ?, 50, 1)')
        .run(name, slug);
      return { category: db.prepare('SELECT * FROM TVCategories WHERE id = ?').get(Number(res.lastInsertRowid)) };
    } catch {
      return reply.code(400).send({ error: 'La categoría ya existe' });
    }
  });

  app.patch('/api/livetv/categories/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body || {}) as { name?: string };
    if (!body.name?.trim()) return reply.code(400).send({ error: 'Nombre inválido' });
    db.prepare('UPDATE TVCategories SET name = ? WHERE id = ?').run(body.name.trim(), id);
    db.prepare('UPDATE TVChannels SET group_title = ? WHERE category_id = ?').run(body.name.trim(), id);
    return { category: db.prepare('SELECT * FROM TVCategories WHERE id = ?').get(id) };
  });

  app.delete('/api/livetv/categories/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const cat = db.prepare('SELECT is_custom FROM TVCategories WHERE id = ?').get(id) as
      | { is_custom: number }
      | undefined;
    if (!cat) return reply.code(404).send({ error: 'Categoría no encontrada' });
    if (cat.is_custom === 0) return reply.code(400).send({ error: 'Las categorías base no se eliminan' });
    db.prepare('DELETE FROM TVCategories WHERE id = ?').run(id);
    return { ok: true };
  });

  app.get('/api/livetv/channels', { preHandler: requireAuth }, async (req) => {
    const user = req.zyUser!;
    const q = (req.query as {
      categoryId?: string;
      playlistId?: string;
      q?: string;
      favoritesOnly?: string;
      includeInactive?: string;
    });
    const isAdmin = Boolean(user.permissions.admin || user.roleName === 'Administrador');
    // Only administrators can request the unfiltered channel inventory.
    const includeInactive = isAdmin && q.includeInactive === '1';

    const rows = db
      .prepare(
        `SELECT ch.*, cat.name as category_name, p.name as playlist_name, p.is_active as playlist_active,
                (SELECT 1 FROM Favorites f WHERE f.user_id = ? AND f.target_type = 'channel' AND f.target_id = ch.id) as is_favorite
         FROM TVChannels ch
         JOIN Playlists p ON p.id = ch.playlist_id
         LEFT JOIN TVCategories cat ON cat.id = ch.category_id
         ORDER BY ch.id ASC`
      )
      .all(user.id) as Array<Record<string, unknown>>;

    const search = (q.q || '').trim().toLowerCase();
    const filtered = rows.filter((ch) => {
      if (!includeInactive && Number(ch.is_published) !== 1) return false;
      if (!includeInactive && (Number(ch.is_active) === 0 || Number(ch.playlist_active) === 0)) {
        return false;
      }
      if (q.categoryId && Number(ch.category_id) !== Number(q.categoryId)) return false;
      if (q.playlistId && Number(ch.playlist_id) !== Number(q.playlistId)) return false;
      if (q.favoritesOnly === '1' && Number(ch.is_favorite) !== 1) return false;
      if (search && !String(ch.name).toLowerCase().includes(search) && !String(ch.group_title).toLowerCase().includes(search)) {
        return false;
      }
      return true;
    });

    const recentChannels = db
      .prepare(
        `SELECT ch.*, cat.name as category_name
         FROM PlaybackHistory h
         JOIN TVChannels ch ON ch.id = h.channel_id
         JOIN Playlists p ON p.id = ch.playlist_id
         LEFT JOIN TVCategories cat ON cat.id = ch.category_id
         WHERE h.user_id = ? AND h.channel_id IS NOT NULL AND ch.is_published = 1 AND ch.is_active = 1 AND p.is_active = 1
         ORDER BY h.last_played_at DESC
         LIMIT 10`
      )
      .all(user.id);

    return { channels: filtered, recentChannels };
  });

  app.patch('/api/livetv/channels/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body || {}) as {
      name?: string;
      categoryId?: number;
      useProxy?: boolean;
      isActive?: boolean;
      isPublished?: boolean;
      tvgLogo?: string;
    };
    const existing = db.prepare('SELECT id FROM TVChannels WHERE id = ?').get(id);
    if (!existing) return reply.code(404).send({ error: 'Canal no encontrado' });

    if (body.name?.trim()) db.prepare('UPDATE TVChannels SET name = ? WHERE id = ?').run(body.name.trim(), id);
    if (body.categoryId !== undefined) {
      const cat = db.prepare('SELECT name FROM TVCategories WHERE id = ?').get(body.categoryId) as
        | { name: string }
        | undefined;
      db.prepare('UPDATE TVChannels SET category_id = ?, group_title = COALESCE(?, group_title) WHERE id = ?').run(
        body.categoryId,
        cat?.name || null,
        id
      );
    }
    if (body.useProxy !== undefined) db.prepare('UPDATE TVChannels SET use_proxy = ? WHERE id = ?').run(body.useProxy ? 1 : 0, id);
    if (body.isActive !== undefined) db.prepare('UPDATE TVChannels SET is_active = ? WHERE id = ?').run(body.isActive ? 1 : 0, id);
    if (body.isPublished !== undefined) db.prepare('UPDATE TVChannels SET is_published = ? WHERE id = ?').run(body.isPublished ? 1 : 0, id);
    if (body.tvgLogo !== undefined) db.prepare('UPDATE TVChannels SET tvg_logo = ? WHERE id = ?').run(body.tvgLogo.trim(), id);

    return { channel: db.prepare('SELECT * FROM TVChannels WHERE id = ?').get(id) };
  });

  app.delete('/api/livetv/channels/:id', { preHandler: requireAdmin }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    db.prepare('DELETE FROM TVChannels WHERE id = ?').run(id);
    return { ok: true };
  });

  app.get('/api/livetv/proxy', async (req, reply) => {
    const rl = proxyLimiter.consume(`proxy:${req.ip}`);
    if (!rl.allowed) {
      return reply.code(429).send({ error: 'Límite de solicitudes del proxy HLS excedido' });
    }

    const user = authenticateRequest(req, true);
    if (!user) return reply.code(401).send({ error: 'No autorizado para usar el proxy HLS' });

    const q = (req.query || {}) as { channelId?: string; url?: string; st?: string };
    const channelId = Number(q.channelId);
    if (!channelId) return reply.code(400).send({ error: 'channelId requerido' });

    const ticket = q.st || createStreamTicket(user.sessionId, user.id);
    return proxyHlsResource(db, reply, {
      channelId,
      targetUrl: q.url,
      streamTicket: ticket,
      isAdmin: Boolean(user.permissions.admin || user.roleName === 'Administrador'),
    });
  });

  // Announcements are broadcast to every authenticated non-admin user.
  app.get('/api/announcements', { preHandler: requireAuth }, async () => {
    const rows = db.prepare(
      "SELECT id, title, message, created_at FROM Announcements WHERE is_active = 1 ORDER BY created_at DESC LIMIT 20"
    ).all();
    return { announcements: rows };
  });

  app.get('/api/admin/announcements', { preHandler: requireAdmin }, async () => {
    const announcements = db.prepare(
      'SELECT a.*, u.username as author_username FROM Announcements a LEFT JOIN Users u ON u.id = a.created_by ORDER BY a.created_at DESC LIMIT 100'
    ).all();
    return { announcements };
  });

  app.post('/api/announcements', { preHandler: requireAdmin }, async (req, reply) => {
    const body = (req.body || {}) as { title?: string; message?: string };
    const title = String(body.title || '').trim().slice(0, 140);
    const message = String(body.message || '').trim().slice(0, 5000);
    if (!title || !message) return reply.code(400).send({ error: 'Escribe un título y un mensaje para el anuncio' });
    const result = db.prepare(
      'INSERT INTO Announcements (title, message, created_by) VALUES (?, ?, ?)'
    ).run(title, message, req.zyUser!.id);
    const announcementId = Number(result.lastInsertRowid);
    logActivity(db, req.zyUser!.id, 'announcement_created', 'announcements', `Anuncio '${title}' publicado`, req.ip);
    return { announcement: db.prepare('SELECT * FROM Announcements WHERE id = ?').get(announcementId) };
  });

  app.patch('/api/announcements/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body || {}) as { isActive?: boolean };
    const existing = db.prepare('SELECT id FROM Announcements WHERE id = ?').get(id);
    if (!existing) return reply.code(404).send({ error: 'Anuncio no encontrado' });
    if (body.isActive !== undefined) {
      db.prepare("UPDATE Announcements SET is_active = ?, updated_at = datetime('now') WHERE id = ?")
        .run(body.isActive ? 1 : 0, id);
    }
    return { announcement: db.prepare('SELECT * FROM Announcements WHERE id = ?').get(id) };
  });

  app.delete('/api/announcements/:id', { preHandler: requireAdmin }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    db.prepare('DELETE FROM Announcements WHERE id = ?').run(id);
    return { ok: true };
  });

  // ==================== ADMIN: USERS, DEVICES, SESSIONS, SETTINGS, LOGS, BACKUPS ====================
  app.get('/api/admin/roles', { preHandler: requireAdmin }, async () => {
    return { roles: listRoles(db) };
  });

  app.get('/api/admin/users', { preHandler: requireAdmin }, async () => {
    return { users: listUsers(db) };
  });

  app.post('/api/admin/users', { preHandler: requireAdmin }, async (req, reply) => {
    const body = (req.body || {}) as {
      username?: string;
      displayName?: string;
      password?: string;
      roleName?: string;
      allowedLibraryIds?: number[];
    };
    try {
      const created = createUser(db, {
        username: body.username || '',
        displayName: body.displayName || '',
        password: body.password || '',
        roleName: body.roleName || 'Usuario',
        allowedLibraryIds: body.allowedLibraryIds,
      });
      logActivity(db, req.zyUser!.id, 'user_created', 'security', `Usuario '${created.username}' creado`, req.ip);
      return { user: created };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Error al crear usuario' });
    }
  });

  app.patch('/api/admin/users/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body || {}) as {
      displayName?: string;
      password?: string;
      roleName?: string;
      isBlocked?: boolean;
      allowedLibraryIds?: number[];
    };
    try {
      const updated = updateUser(db, id, body);
      logActivity(db, req.zyUser!.id, 'user_updated', 'security', `Usuario #${id} actualizado`, req.ip);
      return { user: updated };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Error al actualizar usuario' });
    }
  });

  app.delete('/api/admin/users/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    try {
      deleteUser(db, id, req.zyUser!.id);
      logActivity(db, req.zyUser!.id, 'user_deleted', 'security', `Usuario #${id} eliminado`, req.ip);
      return { ok: true };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Error al eliminar usuario' });
    }
  });

  app.get('/api/admin/devices', { preHandler: requireAdmin }, async () => {
    return { devices: listDevices(db) };
  });

  app.patch('/api/admin/devices/:id', { preHandler: requireAdmin }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = (req.body || {}) as { isAuthorized?: boolean; deviceName?: string };
    if (body.isAuthorized !== undefined) {
      setDeviceAuthorization(db, id, body.isAuthorized);
    }
    if (body.deviceName?.trim()) {
      db.prepare('UPDATE Devices SET device_name = ? WHERE id = ?').run(body.deviceName.trim(), id);
    }
    return { ok: true };
  });

  app.delete('/api/admin/devices/:id', { preHandler: requireAdmin }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    deleteDevice(db, id);
    return { ok: true };
  });

  app.get('/api/admin/sessions', { preHandler: requireAdmin }, async () => {
    return { sessions: listActiveSessions(db) };
  });

  app.delete('/api/admin/sessions/:id', { preHandler: requireAdmin }, async (req) => {
    const sessionId = (req.params as { id: string }).id;
    revokeSession(db, sessionId);
    logActivity(db, req.zyUser!.id, 'session_revoked', 'security', `Sesión ${sessionId} revocada`, req.ip);
    return { ok: true };
  });

  app.get('/api/admin/settings', { preHandler: requireAdmin }, async () => {
    return { settings: getAllSettings(db) };
  });

  app.patch('/api/admin/settings', { preHandler: requireAdmin }, async (req) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const allowedKeys = [
      'serverName',
      'configuredPort',
      'requireDeviceApproval',
      'transcodeMode',
      'transcodeMaxConcurrent',
      'transcodeDefaultQuality',
      'transcodeHwAccel',
      'metadataAgent',
      'hlsProxyEnabled',
      'authorizedProxyOrigins',
      'authorizedLocalHosts',
      'localOnlyBind',
    ];
    for (const key of allowedKeys) {
      if (body[key] !== undefined) {
        setSetting(db, key, body[key]);
      }
    }
    logActivity(db, req.zyUser!.id, 'settings_updated', 'system', 'Configuración del servidor actualizada', req.ip);
    return { settings: getAllSettings(db) };
  });

  app.get('/api/admin/logs', { preHandler: requireAdmin }, async (req) => {
    const limit = Math.min(250, Number((req.query as { limit?: string }).limit) || 100);
    const logs = db
      .prepare(
        `SELECT l.*, u.username
         FROM ActivityLogs l
         LEFT JOIN Users u ON u.id = l.user_id
         ORDER BY l.id DESC
         LIMIT ?`
      )
      .all(limit);
    return { logs };
  });

  app.get('/api/admin/backups', { preHandler: requireAdmin }, async () => {
    const dir = getBackupsDir();
    fs.mkdirSync(dir, { recursive: true });
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.db'))
      .map((filename) => {
        const full = path.join(dir, filename);
        const stat = fs.statSync(full);
        return {
          filename,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { backups: files };
  });

  app.post('/api/admin/backups', { preHandler: requireAdmin }, async (req) => {
    const created = await createDatabaseBackup(db);
    logActivity(db, req.zyUser!.id, 'backup_created', 'database', `Copia ${created.filename} generada`, req.ip);
    return { backup: created };
  });

  app.get('/api/admin/backups/:filename/download', async (req, reply) => {
    const user = authenticateRequest(req, true);
    if (!user || (!user.permissions.admin && user.roleName !== 'Administrador')) {
      return reply.code(403).send({ error: 'No autorizado' });
    }
    const filename = path.basename((req.params as { filename: string }).filename);
    const backupsDir = getBackupsDir();
    const full = path.resolve(backupsDir, filename);
    if (!isPathInsideDirectory(full, backupsDir) || !fs.existsSync(full)) {
      return reply.code(404).send({ error: 'Copia de seguridad no encontrada' });
    }
    reply.header('Content-Disposition', `attachment; filename="${filename}"`);
    reply.header('Content-Type', 'application/octet-stream');
    return reply.send(fs.createReadStream(full));
  });

  app.delete('/api/admin/backups/:filename', { preHandler: requireAdmin }, async (req, reply) => {
    const filename = path.basename((req.params as { filename: string }).filename);
    const backupsDir = getBackupsDir();
    const full = path.resolve(backupsDir, filename);
    if (!isPathInsideDirectory(full, backupsDir) || !fs.existsSync(full)) {
      return reply.code(404).send({ error: 'Copia no encontrada' });
    }
    fs.unlinkSync(full);
    return { ok: true };
  });
}
