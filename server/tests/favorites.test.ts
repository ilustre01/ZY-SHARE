import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createZyShareServer } from '../src/app.ts';
import { waitForProbeQueue } from '../src/libraries/libraryScanner.ts';

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json() as unknown;
  assert.equal(response.ok, true, 'HTTP ' + response.status + ': ' + JSON.stringify(body));
  return body as T;
}

function auth(token: string): Record<string, string> {
  return { Authorization: 'Bearer ' + token };
}

function jsonAuth(token: string): Record<string, string> {
  return { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
}

test('favorites are persistent per user for films, series, songs and albums', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zy-share-favorites-'));
  const dbPath = path.join(root, 'favorites.db');
  const moviesDir = path.join(root, 'movies');
  const seriesDir = path.join(root, 'series');
  const musicDir = path.join(root, 'music', 'Album Uno');
  fs.mkdirSync(moviesDir, { recursive: true });
  fs.mkdirSync(path.join(seriesDir, 'Serie Ejemplo', 'Season 01'), { recursive: true });
  fs.mkdirSync(musicDir, { recursive: true });
  fs.writeFileSync(path.join(moviesDir, 'Pelicula.Favorita.2025.mp4'), Buffer.from('movie test bytes'));
  fs.writeFileSync(path.join(seriesDir, 'Serie Ejemplo', 'Season 01', 'Serie.Ejemplo.S01E01.Piloto.mkv'), Buffer.from('episode test bytes'));
  fs.writeFileSync(path.join(seriesDir, 'Serie Ejemplo', 'Season 01', 'Serie.Ejemplo.S01E02.Segundo.mkv'), Buffer.from('episode test bytes'));
  fs.writeFileSync(path.join(musicDir, '01 - Cancion Uno.mp3'), Buffer.from('music test bytes'));
  fs.writeFileSync(path.join(musicDir, '02 - Cancion Dos.mp3'), Buffer.from('music test bytes'));

  let server = await createZyShareServer({ port: 0, dbPath, disableVite: true });
  let baseUrl = '';
  const listen = async () => {
    await server.app.listen({ port: 0, host: '127.0.0.1' });
    const address = server.app.server.address();
    assert.ok(address && typeof address === 'object');
    baseUrl = 'http://127.0.0.1:' + address.port;
  };

  try {
    await listen();
    const admin = await json<{ token: string }>(baseUrl + '/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: 'Admin', password: 'Password123!' }),
    });
    const adminHeaders = jsonAuth(admin.token);

    const movieLibrary = await json<{ scan: { addedFiles: number } }>(baseUrl + '/api/libraries', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'Favoritos Cine', category: 'Películas', folderPath: moviesDir }),
    });
    assert.equal(movieLibrary.scan.addedFiles, 1);

    const seriesLibrary = await json<{ scan: { addedFiles: number } }>(baseUrl + '/api/libraries', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'Favoritos Series', category: 'Series', folderPath: seriesDir }),
    });
    assert.equal(seriesLibrary.scan.addedFiles, 2);

    const musicLibrary = await json<{ scan: { addedFiles: number } }>(baseUrl + '/api/libraries', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'Favoritos Música', category: 'Música', folderPath: path.join(root, 'music') }),
    });
    assert.equal(musicLibrary.scan.addedFiles, 2);

    const movieCatalog = await json<{ movies: Array<{ media_file_id: number }> }>(baseUrl + '/api/catalog/movies', { headers: adminHeaders });
    const seriesCatalog = await json<{ series: Array<{ id: number; is_favorite?: number }> }>(baseUrl + '/api/catalog/series', { headers: adminHeaders });
    const musicCatalog = await json<{ items: Array<{ id: number; relative_path: string }> }>(baseUrl + '/api/catalog/media?type=music&limit=100', { headers: adminHeaders });
    assert.equal(movieCatalog.movies.length, 1);
    assert.equal(seriesCatalog.series.length, 1);
    assert.equal(musicCatalog.items.length, 2);

    // The server resolves the next episode by season/episode order.
    const seriesDetail = await json<{ episodes: Array<{ media_file_id: number; season_number: number; episode_number: number }> }>(
      baseUrl + '/api/catalog/series/' + seriesCatalog.series[0].id,
      { headers: adminHeaders }
    );
    assert.equal(seriesDetail.episodes.length, 2);
    const firstEpisode = seriesDetail.episodes.find((episode) => episode.episode_number === 1);
    const secondEpisode = seriesDetail.episodes.find((episode) => episode.episode_number === 2);
    assert.ok(firstEpisode);
    assert.ok(secondEpisode);
    const firstEpisodeDetail = await json<{ nextEpisode: { media_file_id: number; episode_number: number } | null }>(
      baseUrl + '/api/catalog/media/' + firstEpisode.media_file_id,
      { headers: adminHeaders }
    );
    assert.equal(firstEpisodeDetail.nextEpisode?.media_file_id, secondEpisode.media_file_id);
    assert.equal(firstEpisodeDetail.nextEpisode?.episode_number, 2);

    await json(baseUrl + '/api/admin/users', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        username: 'favoritesuser',
        displayName: 'Favorites User',
        password: 'UserPass123!',
        roleName: 'Usuario',
      }),
    });
    await json(baseUrl + '/api/admin/users', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        username: 'otheruser',
        displayName: 'Other User',
        password: 'OtherPass123!',
        roleName: 'Usuario',
      }),
    });

    const userLogin = await json<{ token: string }>(baseUrl + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'favoritesuser', password: 'UserPass123!' }),
    });
    const otherLogin = await json<{ token: string }>(baseUrl + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'otheruser', password: 'OtherPass123!' }),
    });
    const userHeaders = jsonAuth(userLogin.token);
    const otherHeaders = auth(otherLogin.token);

    // Film, series, song and album favorites are stored against this account.
    const movieFavorite = await json<{ active: boolean }>(baseUrl + '/api/user/favorites', {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({ targetType: 'media', targetId: movieCatalog.movies[0].media_file_id }),
    });
    assert.equal(movieFavorite.active, true);
    const seriesFavorite = await json<{ active: boolean }>(baseUrl + '/api/user/favorites', {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({ targetType: 'series', targetId: seriesCatalog.series[0].id }),
    });
    assert.equal(seriesFavorite.active, true);
    const songFavorite = await json<{ active: boolean }>(baseUrl + '/api/user/favorites', {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({ targetType: 'media', targetId: musicCatalog.items[0].id }),
    });
    assert.equal(songFavorite.active, true);
    const albumFavorite = await json<{ active: boolean }>(baseUrl + '/api/user/favorite-albums', {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({ albumKey: 'folder:album uno', title: 'Album Uno', artist: 'Agrupado por carpeta' }),
    });
    assert.equal(albumFavorite.active, true);

    const favorites = await json<{
      videos: Array<{ target_id: number }>;
      music: Array<{ target_id: number }>;
      series: Array<{ id: number }>;
      albums: Array<{ album_key: string; tracks: Array<{ id: number }> }>;
    }>(baseUrl + '/api/user/favorites', { headers: userHeaders });
    assert.equal(favorites.videos.length, 1);
    assert.equal(favorites.music.length, 1);
    assert.equal(favorites.series.length, 1);
    assert.equal(favorites.albums.length, 1);
    assert.equal(favorites.albums[0].tracks.length, 2);

    // A second account receives a separate, empty favorites collection.
    const otherFavorites = await json<{ videos: unknown[]; music: unknown[]; series: unknown[]; albums: unknown[] }>(
      baseUrl + '/api/user/favorites',
      { headers: otherHeaders }
    );
    assert.equal(otherFavorites.videos.length, 0);
    assert.equal(otherFavorites.music.length, 0);
    assert.equal(otherFavorites.series.length, 0);
    assert.equal(otherFavorites.albums.length, 0);

    // Toggling an existing favorite removes it without affecting other types.
    const removedSong = await json<{ active: boolean }>(baseUrl + '/api/user/favorites', {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({ targetType: 'media', targetId: musicCatalog.items[0].id }),
    });
    assert.equal(removedSong.active, false);
    const afterRemove = await json<{ music: unknown[]; albums: Array<{ tracks: unknown[] }> }>(
      baseUrl + '/api/user/favorites',
      { headers: userHeaders }
    );
    assert.equal(afterRemove.music.length, 0);
    assert.equal(afterRemove.albums[0].tracks.length, 2);

    await waitForProbeQueue();
    await server.app.close();
    server = await createZyShareServer({ port: 0, dbPath, disableVite: true });
    await listen();

    const loginAfterRestart = await json<{ token: string }>(baseUrl + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'favoritesuser', password: 'UserPass123!' }),
    });
    const persisted = await json<{
      videos: unknown[];
      music: unknown[];
      series: unknown[];
      albums: Array<{ tracks: unknown[] }>;
    }>(baseUrl + '/api/user/favorites', { headers: auth(loginAfterRestart.token) });
    assert.equal(persisted.videos.length, 1);
    assert.equal(persisted.music.length, 0);
    assert.equal(persisted.series.length, 1);
    assert.equal(persisted.albums.length, 1);
    assert.equal(persisted.albums[0].tracks.length, 2);
  } finally {
    try { await waitForProbeQueue(); } catch { /* drain pending metadata tasks if possible */ }
    try { await server.app.close(); } catch { /* app may already be closed for restart */ }
    fs.rmSync(root, { recursive: true, force: true });
  }
});
