import type { DatabaseSync } from 'node:sqlite';
import type { FastifyReply } from 'fastify';
import { Readable, Transform } from 'node:stream';
import { getSetting } from '../database/db.ts';
import { validateOutboundUrl } from '../security/ssrf.ts';

const MAX_PROXY_BYTES = 100 * 1024 * 1024; // 100MB cap per proxied playlist/segment
const PROXY_TIMEOUT_MS = 35_000;

export function rewriteM3u8PlaylistUrls(
  playlistText: string,
  baseUrl: string,
  channelId: number,
  streamTicket: string
): string {
  const lines = playlistText.split(/\r?\n/);
  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      // Rewrite URI="..." attributes inside #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA, etc.
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/gi, (_m, rawUri: string) => {
          try {
            const abs = new URL(rawUri, baseUrl).toString();
            const proxied = `/api/livetv/proxy?channelId=${channelId}&url=${encodeURIComponent(abs)}&st=${encodeURIComponent(streamTicket)}`;
            return `URI="${proxied}"`;
          } catch {
            return `URI="${rawUri}"`;
          }
        });
      }

      try {
        const abs = new URL(trimmed, baseUrl).toString();
        return `/api/livetv/proxy?channelId=${channelId}&url=${encodeURIComponent(abs)}&st=${encodeURIComponent(streamTicket)}`;
      } catch {
        return line;
      }
    })
    .join('\n');
}

export async function proxyHlsResource(
  db: DatabaseSync,
  reply: FastifyReply,
  options: {
    channelId: number;
    targetUrl?: string;
    streamTicket: string;
    isAdmin?: boolean;
  }
): Promise<FastifyReply> {
  const hlsProxyEnabled = getSetting<boolean>(db, 'hlsProxyEnabled', true);
  if (!hlsProxyEnabled) {
    return reply.code(403).send({ error: 'El proxy HLS está desactivado en la configuración del servidor' });
  }

  const channel = db
    .prepare(
      `SELECT c.id, c.stream_url, c.is_active, c.is_published, p.is_active as playlist_active
       FROM TVChannels c
       JOIN Playlists p ON p.id = c.playlist_id
       WHERE c.id = ?`
    )
    .get(options.channelId) as
    | { id: number; stream_url: string; is_active: number; is_published: number; playlist_active: number }
    | undefined;

  if (!channel || (!options.isAdmin && (channel.is_published !== 1 || channel.is_active === 0 || channel.playlist_active === 0))) {
    return reply.code(404).send({ error: 'Canal no encontrado, no publicado o inactivo' });
  }

  const authorizedLocalHosts = getSetting<string[]>(db, 'authorizedLocalHosts', []);
  const adminAuthorizedOrigins = getSetting<string[]>(db, 'authorizedProxyOrigins', []);

  // Derive authorized origins from channel URL + admin settings
  let channelOrigin = '';
  try {
    channelOrigin = new URL(channel.stream_url).origin.toLowerCase();
  } catch {
    return reply.code(400).send({ error: 'URL base del canal inválida' });
  }

  const urlToFetch = options.targetUrl ? options.targetUrl : channel.stream_url;
  const validation = await validateOutboundUrl(urlToFetch, {
    authorizedLocalHosts,
  });
  if (!validation.allowed || !validation.url) {
    return reply.code(403).send({ error: validation.reason || 'Destino bloqueado por seguridad' });
  }

  // Verify the requested URL belongs to either the channel origin or an admin-authorized origin
  // (or allow CDN segment redirections validated below while rejecting arbitrary unrelated hosts when no targetUrl chain)
  const requestedOrigin = validation.url.origin.toLowerCase();
  if (
    options.targetUrl &&
    requestedOrigin !== channelOrigin &&
    adminAuthorizedOrigins.length > 0 &&
    !adminAuthorizedOrigins.map((o) => o.toLowerCase()).includes(requestedOrigin)
  ) {
    // Allow same base domain (e.g. CDN subdomain) only
    const chHost = new URL(channelOrigin).hostname;
    const reqHost = validation.url.hostname;
    const chRoot = chHost.split('.').slice(-2).join('.');
    const reqRoot = reqHost.split('.').slice(-2).join('.');
    if (chRoot !== reqRoot) {
      return reply.code(403).send({ error: 'Origen de segmento no autorizado para este canal' });
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);
  let streamingBody = false;

  try {
    let currentUrl = validation.url.toString();
    let response: Response | null = null;

    for (let hop = 0; hop <= 3; hop++) {
      const res = await fetch(currentUrl, {
        signal: controller.signal,
        redirect: 'manual',
        headers: {
          'User-Agent': 'ZY-SHARE-HLS-PROXY/1.0',
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) {
          return reply.code(502).send({ error: 'Redirección sin destino' });
        }
        const resolvedNext = new URL(loc, currentUrl).toString();
        const nextCheck = await validateOutboundUrl(resolvedNext, { authorizedLocalHosts });
        if (!nextCheck.allowed || !nextCheck.url) {
          return reply.code(403).send({ error: nextCheck.reason || 'Redirección bloqueada por SSRF' });
        }
        currentUrl = nextCheck.url.toString();
        continue;
      }

      response = res;
      break;
    }

    if (!response) {
      return reply.code(502).send({ error: 'Demasiadas redirecciones desde la fuente' });
    }

    if (!response.ok) {
      return reply.code(response.status).send({ error: `Fuente respondió HTTP ${response.status}` });
    }

    const contentLength = Number(response.headers.get('content-length') || '0');
    if (contentLength > MAX_PROXY_BYTES) {
      return reply.code(413).send({ error: 'Recurso excede el tamaño máximo permitido' });
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const isManifest =
      currentUrl.toLowerCase().includes('.m3u8') ||
      contentType.includes('mpegurl') ||
      contentType.includes('x-mpegurl');

    if (isManifest) {
      const text = await response.text();
      if (text.length > 5 * 1024 * 1024) {
        return reply.code(413).send({ error: 'Playlist HLS demasiado grande' });
      }
      const rewritten = rewriteM3u8PlaylistUrls(text, currentUrl, options.channelId, options.streamTicket);
      reply.header('Content-Type', 'application/vnd.apple.mpegurl');
      reply.header('Cache-Control', 'no-store');
      return reply.send(rewritten);
    }

    if (!response.body) {
      return reply.code(502).send({ error: 'La fuente no entregó contenido de vídeo' });
    }

    // Stream segments to the client instead of buffering an entire segment in RAM.
    let streamedBytes = 0;
    const body = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream).pipe(
      new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          streamedBytes += chunk.length;
          if (streamedBytes > MAX_PROXY_BYTES) {
            callback(new Error('Segmento excede el límite permitido'));
            return;
          }
          callback(null, chunk);
        },
      })
    );
    streamingBody = true;
    body.once('end', () => clearTimeout(timer));
    body.once('close', () => clearTimeout(timer));
    body.once('error', () => clearTimeout(timer));

    reply.header('Content-Type', contentType || 'video/mp2t');
    reply.header('Cache-Control', 'private, max-age=30');
    const upstreamLength = response.headers.get('content-length');
    if (upstreamLength) reply.header('Content-Length', upstreamLength);
    return reply.send(body);
  } catch (err) {
    const msg = err instanceof Error && err.name === 'AbortError'
      ? 'Tiempo de espera agotado al conectar con la transmisión'
      : 'No se pudo conectar con la fuente de transmisión';
    return reply.code(504).send({ error: msg });
  } finally {
    if (!streamingBody) clearTimeout(timer);
  }
}
