import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createZyShareServer } from '../src/app.ts';
import { waitForProbeQueue } from '../src/libraries/libraryScanner.ts';

type JsonHeaders = Record<string, string>;

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const text = await response.text();
  let body: unknown = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = { error: text }; }
  assert.equal(response.ok, true, 'HTTP ' + response.status + ': ' + JSON.stringify(body));
  return body as T;
}

function jsonHeaders(token: string): JsonHeaders {
  return { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('server restart automatically imports new music tracks and music videos from saved libraries', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zy-share-startup-scan-'));
  const dbPath = path.join(tempRoot, 'zy-share.db');
  const musicRoot = path.join(tempRoot, 'drive-d', 'Musica');
  const videoRoot = path.join(tempRoot, 'drive-e', 'Videos musicales');
  fs.mkdirSync(path.join(musicRoot, 'Artista', 'Album'), { recursive: true });
  fs.mkdirSync(path.join(videoRoot, 'Artista'), { recursive: true });

  const makeAudio = (target: string, frequency: number) => {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    execFileSync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'sine=frequency=' + frequency + ':duration=0.8',
      '-c:a', 'flac', target,
    ]);
  };
  const makeVideo = (target: string, color: string) => {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    execFileSync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=' + color + ':s=160x90:d=0.8',
      '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', target,
    ]);
  };

  makeAudio(path.join(musicRoot, 'Artista', 'Album', 'Tema-01.flac'), 660);
  makeVideo(path.join(videoRoot, 'Artista', 'Videoclip-01.mp4'), 'blue');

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
    const setup = await requestJson<{ token: string }>(baseUrl + '/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', displayName: 'Admin', password: 'Password123!' }),
    });
    const headers = jsonHeaders(setup.token);

    const musicLibrary = await requestJson<{ library: { id: number }; scan: { addedFiles: number; pendingFiles?: number; metadataPendingFiles?: number } }>(
      baseUrl + '/api/libraries',
      {
        method: 'POST', headers,
        body: JSON.stringify({ name: 'Música de inicio', category: 'Música', folderPath: musicRoot }),
      },
    );
    const videoLibrary = await requestJson<{ library: { id: number }; scan: { addedFiles: number; pendingFiles?: number; metadataPendingFiles?: number } }>(
      baseUrl + '/api/libraries',
      {
        method: 'POST', headers,
        body: JSON.stringify({ name: 'Videoclips de inicio', category: 'Vídeos musicales', folderPath: videoRoot }),
      },
    );
    assert.equal(musicLibrary.scan.addedFiles, 1);
    assert.equal(videoLibrary.scan.addedFiles, 1);
    assert.equal(musicLibrary.scan.pendingFiles, 0);
    assert.equal(videoLibrary.scan.pendingFiles, 0);
    assert.equal(musicLibrary.scan.metadataPendingFiles, 0);
    assert.equal(videoLibrary.scan.metadataPendingFiles, 0);

    await waitForProbeQueue();
    await server.app.close();

    // These files arrive while the server is offline. They must be imported
    // on the next production startup without requiring a manual rescan.
    makeAudio(path.join(musicRoot, 'Artista', 'Album', 'Tema-02.flac'), 880);
    makeVideo(path.join(videoRoot, 'Artista', 'Videoclip-02.mp4'), 'green');

    server = await createZyShareServer({
      port: 0,
      dbPath,
      disableVite: true,
      autoScanOnStart: true,
      autoScanIntervalMs: 750,
    });
    await listen();

    let musicTotal = 0;
    let videoTotal = 0;
    let musicScan: { status: string; addedFiles: number; pendingFiles?: number; metadataPendingFiles?: number } | undefined;
    let videoScan: { status: string; addedFiles: number; pendingFiles?: number; metadataPendingFiles?: number } | undefined;
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const [music, videos, libraries] = await Promise.all([
        requestJson<{ total: number }>(baseUrl + '/api/catalog/media?type=music&limit=200', { headers }),
        requestJson<{ total: number }>(baseUrl + '/api/catalog/media?type=video&musicVideos=1&limit=200', { headers }),
        requestJson<{
          scans: Array<{
            libraryId: number;
            status: string;
            addedFiles: number;
            pendingFiles?: number;
            metadataPendingFiles?: number;
          }>;
        }>(baseUrl + '/api/libraries', { headers }),
      ]);
      musicTotal = music.total;
      videoTotal = videos.total;
      musicScan = libraries.scans.find((scan) => scan.libraryId === musicLibrary.library.id);
      videoScan = libraries.scans.find((scan) => scan.libraryId === videoLibrary.library.id);
      const scansComplete = musicScan?.status === 'completed' && videoScan?.status === 'completed' &&
        (musicScan.pendingFiles || 0) === 0 && (videoScan.pendingFiles || 0) === 0 &&
        (musicScan.metadataPendingFiles || 0) === 0 && (videoScan.metadataPendingFiles || 0) === 0;
      if (musicTotal === 2 && videoTotal === 2 && scansComplete) break;
      await delay(50);
    }

    assert.equal(musicTotal, 2, 'startup scan must import the new song from the saved music library');
    assert.equal(videoTotal, 2, 'startup scan must import the new music video from the saved video library');
    assert.ok(musicScan);
    assert.ok(videoScan);
    assert.equal(musicScan.status, 'completed');
    assert.equal(videoScan.status, 'completed');
    assert.equal(musicScan.addedFiles, 1);
    assert.equal(videoScan.addedFiles, 1);
    assert.equal(musicScan.pendingFiles, 0);
    assert.equal(videoScan.pendingFiles, 0);
    assert.equal(musicScan.metadataPendingFiles, 0);
    assert.equal(videoScan.metadataPendingFiles, 0);

    // New music and music-video files added while the server is online must
    // be discovered by periodic sync, not only by restart or manual scan.
    makeAudio(path.join(musicRoot, 'Artista', 'Album', 'Tema-03.flac'), 990);
    makeVideo(path.join(videoRoot, 'Artista', 'Videoclip-03.mp4'), 'red');
    let onlineMusicTotal = 0;
    let onlineVideoTotal = 0;
    let onlineMusicScan: { status: string; addedFiles: number; pendingFiles?: number; metadataPendingFiles?: number } | undefined;
    let onlineVideoScan: { status: string; addedFiles: number; pendingFiles?: number; metadataPendingFiles?: number } | undefined;
    const onlineDeadline = Date.now() + 10_000;
    while (Date.now() < onlineDeadline) {
      const [music, videos, libraries] = await Promise.all([
        requestJson<{ total: number }>(baseUrl + '/api/catalog/media?type=music&limit=200', { headers }),
        requestJson<{ total: number }>(baseUrl + '/api/catalog/media?type=video&musicVideos=1&limit=200', { headers }),
        requestJson<{
          scans: Array<{
            libraryId: number;
            status: string;
            addedFiles: number;
            pendingFiles?: number;
            metadataPendingFiles?: number;
          }>;
        }>(baseUrl + '/api/libraries', { headers }),
      ]);
      onlineMusicTotal = music.total;
      onlineVideoTotal = videos.total;
      onlineMusicScan = libraries.scans.find((scan) => scan.libraryId === musicLibrary.library.id);
      onlineVideoScan = libraries.scans.find((scan) => scan.libraryId === videoLibrary.library.id);
      const musicComplete = onlineMusicScan?.status === 'completed' &&
        (onlineMusicScan.pendingFiles || 0) === 0 && (onlineMusicScan.metadataPendingFiles || 0) === 0;
      const videosComplete = onlineVideoScan?.status === 'completed' &&
        (onlineVideoScan.pendingFiles || 0) === 0 && (onlineVideoScan.metadataPendingFiles || 0) === 0;
      if (onlineMusicTotal === 3 && onlineVideoTotal === 3 && musicComplete && videosComplete) break;
      await delay(50);
    }
    assert.equal(onlineMusicTotal, 3, 'periodic sync must discover a song added while server is running');
    assert.equal(onlineVideoTotal, 3, 'periodic sync must discover a music video added while server is running');
    assert.ok(onlineMusicScan);
    assert.ok(onlineVideoScan);
    assert.equal(onlineMusicScan.status, 'completed');
    assert.equal(onlineVideoScan.status, 'completed');
    assert.equal(onlineMusicScan.addedFiles, 1);
    assert.equal(onlineVideoScan.addedFiles, 1);
    assert.equal(onlineMusicScan.pendingFiles, 0);
    assert.equal(onlineVideoScan.pendingFiles, 0);
    assert.equal(onlineMusicScan.metadataPendingFiles, 0);
    assert.equal(onlineVideoScan.metadataPendingFiles, 0);
  } finally {
    await waitForProbeQueue();
    await server.app.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
