import type { DatabaseSync } from 'node:sqlite';
import { getSetting } from '../database/db.ts';
import { isHlsStreamUrl, normalizeCategoryName, parseM3UContent, type ParsedM3UChannel } from '../playlists/m3uParser.ts';
import { validateOutboundUrl } from '../security/ssrf.ts';

function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'otros';
}

function ensureCategory(db: DatabaseSync, categoryName: string): number {
  const normalized = normalizeCategoryName(categoryName);
  const existing = db.prepare('SELECT id FROM TVCategories WHERE lower(name) = lower(?)').get(normalized) as
    | { id: number }
    | undefined;
  if (existing) return existing.id;

  const slug = slugify(normalized);
  const bySlug = db.prepare('SELECT id FROM TVCategories WHERE slug = ?').get(slug) as
    | { id: number }
    | undefined;
  if (bySlug) return bySlug.id;

  const res = db
    .prepare('INSERT INTO TVCategories (name, slug, sort_order, is_custom) VALUES (?, ?, 50, 1)')
    .run(normalized, slug);
  return Number(res.lastInsertRowid);
}

export async function fetchExternalPlaylistContent(
  db: DatabaseSync,
  sourceUrl: string
): Promise<string> {
  const authorizedLocalHosts = getSetting<string[]>(db, 'authorizedLocalHosts', []);
  const check = await validateOutboundUrl(sourceUrl, { authorizedLocalHosts });
  if (!check.allowed || !check.url) {
    throw new Error(check.reason || 'URL no permitida');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('Tiempo de espera agotado al descargar la lista M3U (60 segundos).')), 60_000);
  try {
    let currentUrl = check.url.toString();
    for (let redirects = 0; redirects <= 3; redirects++) {
      const res = await fetch(currentUrl, {
        signal: controller.signal,
        redirect: 'manual',
        headers: { 'User-Agent': 'ZY-SHARE-MEDIA-SERVER/1.0' },
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) throw new Error('Redirección inválida');
        const nextUrl = new URL(location, currentUrl).toString();
        const nextCheck = await validateOutboundUrl(nextUrl, { authorizedLocalHosts });
        if (!nextCheck.allowed) {
          throw new Error(nextCheck.reason || 'Redirección bloqueada por seguridad');
        }
        currentUrl = nextUrl;
        continue;
      }

      if (!res.ok) {
        throw new Error(`El servidor remoto respondió HTTP ${res.status}`);
      }

      const contentLength = Number(res.headers.get('content-length') || '0');
      if (contentLength > 10 * 1024 * 1024) {
        throw new Error('La lista M3U supera el límite máximo permitido (10 MB)');
      }

      const text = await res.text();
      if (text.length > 10 * 1024 * 1024) {
        throw new Error('El contenido de la lista supera los 10 MB');
      }
      return text;
    }
    throw new Error('Demasiadas redirecciones al descargar la lista');
  } catch (err) {
    if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw new Error('La descarga de la lista M3U tardó demasiado. Comprueba la URL y la conexión e inténtalo de nuevo.');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

export async function createOrImportPlaylist(
  db: DatabaseSync,
  input: {
    name: string;
    sourceType: 'url_m3u' | 'url_m3u8' | 'file_m3u' | 'file_m3u8' | 'pasted';
    sourceUrl?: string;
    rawContent?: string;
  }
) {
  const name = input.name.trim();
  if (!name) throw new Error('El nombre de la lista es obligatorio');

  let rawContent = input.rawContent || '';
  const sourceUrl = (input.sourceUrl || '').trim();

  if (input.sourceType === 'url_m3u' || input.sourceType === 'url_m3u8') {
    if (!sourceUrl) throw new Error('La URL de la lista es obligatoria');
    if (input.sourceType === 'url_m3u8' && isHlsStreamUrl(sourceUrl)) {
      // Try fetching to detect if it's a single HLS stream or channel list
      rawContent = await fetchExternalPlaylistContent(db, sourceUrl);
    } else {
      rawContent = await fetchExternalPlaylistContent(db, sourceUrl);
    }
  } else if (!rawContent.trim()) {
    throw new Error('Debes proporcionar el contenido M3U/M3U8');
  }

  const parsed = parseM3UContent(rawContent, {
    sourceUrl: sourceUrl || undefined,
    fallbackName: name,
  });

  if (parsed.channels.length === 0) {
    throw new Error('No se encontraron canales o transmisiones válidas en el contenido proporcionado');
  }

  const res = db
    .prepare(
      `INSERT INTO Playlists (name, source_type, source_url, raw_content, is_active, channel_count, last_updated_at)
       VALUES (?, ?, ?, ?, 1, ?, datetime('now'))`
    )
    .run(name, input.sourceType, sourceUrl, rawContent, parsed.channels.length);

  const playlistId = Number(res.lastInsertRowid);
  insertParsedChannels(db, playlistId, parsed.channels);

  return {
    id: playlistId,
    name,
    kind: parsed.kind,
    channelCount: parsed.channels.length,
  };
}

function insertParsedChannels(
  db: DatabaseSync,
  playlistId: number,
  channels: ParsedM3UChannel[]
): void {
  const insertStmt = db.prepare(
    `INSERT INTO TVChannels (playlist_id, category_id, tvg_id, tvg_name, tvg_logo, group_title, name, stream_url, is_hls, use_proxy, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1)`
  );

  db.exec('BEGIN;');
  try {
    for (const ch of channels) {
      const categoryId = ensureCategory(db, ch.groupTitle);
      insertStmt.run(
        playlistId,
        categoryId,
        ch.tvgId,
        ch.tvgName,
        ch.tvgLogo,
        ch.groupTitle,
        ch.name,
        ch.streamUrl,
        ch.isHls ? 1 : 0
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export async function refreshPlaylist(db: DatabaseSync, playlistId: number) {
  const pl = db
    .prepare('SELECT id, name, source_type, source_url, raw_content FROM Playlists WHERE id = ?')
    .get(playlistId) as
    | { id: number; name: string; source_type: string; source_url: string; raw_content: string }
    | undefined;

  if (!pl) throw new Error('Lista no encontrada');

  let content = pl.raw_content;
  if ((pl.source_type === 'url_m3u' || pl.source_type === 'url_m3u8') && pl.source_url) {
    try {
      content = await fetchExternalPlaylistContent(db, pl.source_url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al actualizar lista';
      db.prepare("UPDATE Playlists SET last_error = ?, last_updated_at = datetime('now') WHERE id = ?").run(
        msg,
        pl.id
      );
      throw err;
    }
  }

  const parsed = parseM3UContent(content, {
    sourceUrl: pl.source_url || undefined,
    fallbackName: pl.name,
  });

  // Preserve each administrator's visibility/proxy/category decisions across playlist refreshes.
  const previousChannels = db.prepare(
    `SELECT tvg_id, name, stream_url, category_id, group_title, use_proxy, is_active, is_published
     FROM TVChannels WHERE playlist_id = ?`
  ).all(pl.id) as Array<{
    tvg_id: string;
    name: string;
    stream_url: string;
    category_id: number | null;
    group_title: string;
    use_proxy: number;
    is_active: number;
    is_published: number;
  }>;
  const previousByKey = new Map<string, typeof previousChannels[number]>();
  for (const channel of previousChannels) {
    const key = channel.tvg_id.trim()
      ? `id:${channel.tvg_id.trim().toLowerCase()}|url:${channel.stream_url.trim().toLowerCase()}`
      : `url:${channel.stream_url.trim().toLowerCase()}`;
    previousByKey.set(key, channel);
  }

  db.prepare('DELETE FROM TVChannels WHERE playlist_id = ?').run(pl.id);
  insertParsedChannels(db, pl.id, parsed.channels);

  const refreshedChannels = db.prepare(
    'SELECT id, tvg_id, name, stream_url FROM TVChannels WHERE playlist_id = ?'
  ).all(pl.id) as Array<{ id: number; tvg_id: string; name: string; stream_url: string }>;
  const restorePreferences = db.prepare(
    `UPDATE TVChannels
     SET category_id = ?, group_title = ?, use_proxy = ?, is_active = ?, is_published = ?
     WHERE id = ?`
  );
  for (const channel of refreshedChannels) {
    const key = channel.tvg_id.trim()
      ? `id:${channel.tvg_id.trim().toLowerCase()}|url:${channel.stream_url.trim().toLowerCase()}`
      : `url:${channel.stream_url.trim().toLowerCase()}`;
    const previous = previousByKey.get(key);
    if (!previous) continue;
    restorePreferences.run(
      previous.category_id,
      previous.group_title,
      previous.use_proxy,
      previous.is_active,
      previous.is_published,
      channel.id
    );
  }

  db.prepare(
    `UPDATE Playlists
     SET raw_content = ?, channel_count = ?, last_error = '', last_updated_at = datetime('now')
     WHERE id = ?`
  ).run(content, parsed.channels.length, pl.id);

  return { id: pl.id, channelCount: parsed.channels.length };
}
