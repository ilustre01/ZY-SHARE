// In-memory session credential store (never persisted to localStorage/sessionStorage)
let authToken = '';
let streamTicket = '';
let csrfToken = '';

export function setSessionCredentials(token: string, ticket: string, csrf = ''): void {
  authToken = token;
  streamTicket = ticket;
  csrfToken = csrf;
}

export function clearSessionCredentials(): void {
  authToken = '';
  streamTicket = '';
  csrfToken = '';
}

export function getAuthToken(): string {
  return authToken;
}

export function getStreamTicket(): string {
  return streamTicket;
}

export function buildMediaStreamUrl(
  mediaId: number,
  options?: { mode?: 'direct' | 'direct_stream' | 'transcode'; quality?: string; start?: number }
): string {
  const params = new URLSearchParams();
  if (streamTicket) params.set('st', streamTicket);
  if (options?.mode && options.mode !== 'direct') params.set('mode', options.mode);
  if (options?.quality) params.set('quality', options.quality);
  if (options?.start && options.start > 0) params.set('start', String(Math.floor(options.start)));
  return `/api/stream/${mediaId}?${params.toString()}`;
}

export function buildThumbnailUrl(mediaId: number): string {
  const params = new URLSearchParams();
  if (streamTicket) params.set('st', streamTicket);
  return `/api/thumbnails/${mediaId}?${params.toString()}`;
}

export function buildPosterUrl(kind: 'series' | 'season' | 'movie', id: number): string {
  const params = new URLSearchParams();
  if (streamTicket) params.set('st', streamTicket);
  return `/api/catalog/posters/${kind}/${id}?${params.toString()}`;
}

export function buildGenreImageUrl(genreId: number): string {
  const params = new URLSearchParams();
  if (streamTicket) params.set('st', streamTicket);
  return `/api/catalog/genres/${genreId}/image?${params.toString()}`;
}

export function buildSubtitleUrl(mediaId: number, subIndex: number): string {
  const params = new URLSearchParams();
  if (streamTicket) params.set('st', streamTicket);
  return `/api/media/${mediaId}/subtitles/${subIndex}?${params.toString()}`;
}

export function buildHlsProxyUrl(channelId: number): string {
  const params = new URLSearchParams({ channelId: String(channelId) });
  if (streamTicket) params.set('st', streamTicket);
  return `/api/livetv/proxy?${params.toString()}`;
}

export async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {});
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  if (csrfToken) {
    headers.set('X-ZY-CSRF', csrfToken);
  }
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(url, { ...init, headers });
  const text = await response.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (response.ok && text.trimStart().startsWith('<')) {
        throw new Error('Respuesta inesperada del servidor (HTML en lugar de JSON)');
      }
      data = { error: text };
    }
  }

  if (!response.ok) {
    const errMsg =
      (typeof data === 'object' && data && 'error' in data && String((data as { error: unknown }).error)) ||
      `Error HTTP ${response.status}`;
    throw new Error(errMsg);
  }

  return data as T;
}
