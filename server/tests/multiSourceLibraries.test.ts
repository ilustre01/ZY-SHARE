import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createZyShareServer } from '../src/app.ts';
import { closeDatabase, initDatabase, setSetting } from '../src/database/db.ts';
import { waitForProbeQueue } from '../src/libraries/libraryScanner.ts';

type JsonObject = Record<string, any>;

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json() as T | JsonObject;
  assert.equal(response.ok, true, 'HTTP ' + response.status + ': ' + JSON.stringify(body));
  return body as T;
}

function jsonHeaders(token: string): Record<string, string> {
  return { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
}

function authHeaders(token: string): Record<string, string> {
  return { Authorization: 'Bearer ' + token };
}

function createFixtures(root: string, count: number, prefix: string, extension: string): void {
  fs.mkdirSync(root, { recursive: true });
  for (let index = 0; index < count; index += 1) {
    // Fixture names intentionally repeat across roots. Absolute path + source
    // identity, not the basename, must distinguish files in different folders.
    fs.writeFileSync(path.join(root, prefix + '-' + index + extension), Buffer.from('ZY SHARE multi-source test fixture'));
  }
}

test('multi-source libraries merge folders, reconcile one source only, preserve offline records and survive restart', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zy-share-multi-source-'));
  const dbPath = path.join(tempRoot, 'zy-share-multi-source.db');
  const moviesA = path.join(tempRoot, 'drive-d', 'Peliculas');
  const moviesB = path.join(tempRoot, 'drive-e', 'Peliculas');
  const moviesC = path.join(tempRoot, 'drive-f', 'Cine');
  const musicA = path.join(tempRoot, 'drive-d', 'Musica');
  const musicB = path.join(tempRoot, 'drive-e', 'Albumes');

  createFixtures(moviesA, 20, 'Video', '.mp4');
  createFixtures(moviesB, 15, 'Video', '.mp4');
  createFixtures(moviesC, 10, 'Video', '.mp4');
  createFixtures(musicA, 4, 'Cancion', '.mp3');
  createFixtures(musicB, 3, 'Cancion', '.mp3');

  let server = await createZyShareServer({ port: 0, dbPath, disableVite: true });
  // This suite uses small path-only placeholders to validate multi-source
  // reconciliation. Real metadata extraction is covered by media integration
  // tests; filename-only avoids classifying these deliberate dummy bytes as
  // FFprobe failures.
  const settingsDb = initDatabase(dbPath);
  try { setSetting(settingsDb, 'metadataAgent', 'filename_only'); } finally { closeDatabase(settingsDb); }
  let baseUrl = '';
  const listen = async () => {
    await server.app.listen({ port: 0, host: '127.0.0.1' });
    const address = server.app.server.address();
    assert.ok(address && typeof address === 'object');
    baseUrl = 'http://127.0.0.1:' + address.port;
  };

  try {
    await listen();

    const setup = await requestJson<{ token: string; user: { id: number } }>(
      baseUrl + '/api/auth/setup',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', displayName: 'Admin', password: 'Password123!' }),
      }
    );
    const adminHeaders = jsonHeaders(setup.token);

    // Test 1: the first source indexes 20 video files.
    const first = await requestJson<{ library: { id: number }; source: { id: number }; scan: { addedFiles: number } }>(
      baseUrl + '/api/libraries',
      {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: 'Cine unificado', category: 'Películas', folderPath: moviesA }),
      }
    );
    assert.equal(first.scan.addedFiles, 20);

    // Test 2: posting the same logical library with a different path appends
    // a source; it must not create a second library or replace source one.
    const second = await requestJson<{ library: { id: number }; source: { id: number }; scan: { addedFiles: number }; reusedLibrary: boolean }>(
      baseUrl + '/api/libraries',
      {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: 'Cine unificado', category: 'Películas', folderPath: moviesB }),
      }
    );
    assert.equal(second.reusedLibrary, true);
    assert.equal(second.library.id, first.library.id);
    assert.equal(second.scan.addedFiles, 15);

    // Test 3: add a third source directly to the same library (20 + 15 + 10).
    const third = await requestJson<{ source: { id: number }; scan: { addedFiles: number } }>(
      baseUrl + '/api/libraries/' + first.library.id + '/sources',
      {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ folderPath: moviesC }),
      }
    );
    assert.equal(third.scan.addedFiles, 10);

    // Windows paths are case-insensitive. Registering the same physical folder
    // with different letter casing must be rejected instead of indexing it twice.
    if (process.platform === 'win32') {
      const duplicateCaseResponse = await fetch(
        baseUrl + '/api/libraries/' + first.library.id + '/sources',
        {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ folderPath: moviesC.toUpperCase() }),
        }
      );
      assert.equal(duplicateCaseResponse.status, 409,
        'the same Windows directory with different casing must not become a second source');
    }

    const allMovies = await requestJson<{ total: number; items: Array<{ id: number; file_path: string; file_name: string }> }>(
      baseUrl + '/api/catalog/media?type=movie&limit=200',
      { headers: adminHeaders }
    );
    assert.equal(allMovies.total, 45);
    assert.equal(allMovies.items.filter((item) => item.file_path.startsWith(moviesA)).length, 20);
    assert.equal(allMovies.items.filter((item) => item.file_path.startsWith(moviesB)).length, 15);
    assert.equal(allMovies.items.filter((item) => item.file_path.startsWith(moviesC)).length, 10);

    // Test 4: a second music location is merged with the first one.
    const musicFirst = await requestJson<{ library: { id: number }; scan: { addedFiles: number } }>(
      baseUrl + '/api/libraries',
      {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: 'Música unificada', category: 'Música', folderPath: musicA }),
      }
    );
    assert.equal(musicFirst.scan.addedFiles, 4);
    const musicSecond = await requestJson<{ library: { id: number }; reusedLibrary: boolean; scan: { addedFiles: number } }>(
      baseUrl + '/api/libraries',
      {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: 'Música unificada', category: 'Música', folderPath: musicB }),
      }
    );
    assert.equal(musicSecond.reusedLibrary, true);
    assert.equal(musicSecond.library.id, musicFirst.library.id);
    assert.equal(musicSecond.scan.addedFiles, 3);
    const allMusic = await requestJson<{ total: number }>(
      baseUrl + '/api/catalog/media?type=music&limit=200',
      { headers: adminHeaders }
    );
    assert.equal(allMusic.total, 7);

    // Test 5: a change in source B updates only B; A and C remain indexed.
    const newFile = path.join(moviesB, 'Added-after-first-scan.mp4');
    fs.writeFileSync(newFile, Buffer.from('new fixture'));
    const sourceScan = await requestJson<{ scan: { addedFiles: number; status: string } }>(
      baseUrl + '/api/libraries/' + first.library.id + '/sources/' + second.source.id + '/scan',
      { method: 'POST', headers: authHeaders(setup.token) }
    );
    assert.equal(sourceScan.scan.status, 'completed');
    assert.equal(sourceScan.scan.addedFiles, 1);
    const afterSingleSourceScan = await requestJson<{ total: number; items: Array<{ file_path: string }> }>(
      baseUrl + '/api/catalog/media?type=movie&limit=200',
      { headers: adminHeaders }
    );
    assert.equal(afterSingleSourceScan.total, 46);
    assert.equal(afterSingleSourceScan.items.filter((item) => item.file_path.startsWith(moviesA)).length, 20);
    assert.equal(afterSingleSourceScan.items.filter((item) => item.file_path.startsWith(moviesC)).length, 10);

    // A temporarily unavailable source becomes unavailable without marking
    // its catalog rows missing or touching the other source records.
    const offlinePath = moviesB + '-temporarily-offline';
    fs.renameSync(moviesB, offlinePath);
    const offlineScan = await requestJson<{ scan: { status: string; error?: string } }>(
      baseUrl + '/api/libraries/' + first.library.id + '/sources/' + second.source.id + '/scan',
      { method: 'POST', headers: authHeaders(setup.token) }
    );
    assert.equal(offlineScan.scan.status, 'error');
    fs.renameSync(offlinePath, moviesB);
    const restoredScan = await requestJson<{ scan: { status: string } }>(
      baseUrl + '/api/libraries/' + first.library.id + '/sources/' + second.source.id + '/scan',
      { method: 'POST', headers: authHeaders(setup.token) }
    );
    assert.equal(restoredScan.scan.status, 'completed');

    // A normal user sees all public libraries without being re-created when
    // new folders or libraries have been added.
    await requestJson(baseUrl + '/api/admin/users', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        username: 'mediauser',
        displayName: 'Media User',
        password: 'UserPass123!',
        roleName: 'Usuario',
      }),
    });
    const userLogin = await requestJson<{ token: string }>(baseUrl + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'mediauser', password: 'UserPass123!' }),
    });
    const userHeaders = jsonHeaders(userLogin.token);
    const userMovies = await requestJson<{ total: number }>(
      baseUrl + '/api/catalog/media?type=movie&limit=200',
      { headers: userHeaders }
    );
    const userMusic = await requestJson<{ total: number }>(
      baseUrl + '/api/catalog/media?type=music&limit=200',
      { headers: userHeaders }
    );
    assert.equal(userMovies.total, 46);
    assert.equal(userMusic.total, 7);

    // Drain metadata/thumbnail tasks before closing SQLite, then restart using
    // the exact same database file and assert all source registrations persist.
    await waitForProbeQueue();
    await server.app.close();
    server = await createZyShareServer({ port: 0, dbPath, disableVite: true });
    await listen();

    const librariesAfterRestart = await requestJson<{ libraries: Array<{ id: number; name: string; sources: Array<{ id: number; folder_path: string; is_active: number }> }> }>(
      baseUrl + '/api/libraries',
      { headers: adminHeaders }
    );
    const movieLibrary = librariesAfterRestart.libraries.find((library) => library.id === first.library.id);
    const musicLibrary = librariesAfterRestart.libraries.find((library) => library.id === musicFirst.library.id);
    assert.ok(movieLibrary);
    assert.ok(musicLibrary);
    assert.equal(movieLibrary.sources.filter((source) => source.is_active === 1).length, 3);
    assert.equal(musicLibrary.sources.filter((source) => source.is_active === 1).length, 2);

    const moviesAfterRestart = await requestJson<{ total: number }>(
      baseUrl + '/api/catalog/media?type=movie&limit=200',
      { headers: jsonHeaders(userLogin.token) }
    );
    const musicAfterRestart = await requestJson<{ total: number }>(
      baseUrl + '/api/catalog/media?type=music&limit=200',
      { headers: jsonHeaders(userLogin.token) }
    );
    assert.equal(moviesAfterRestart.total, 46);
    assert.equal(musicAfterRestart.total, 7);
  } finally {
    try { await waitForProbeQueue(); } catch { /* finish best-effort background media work */ }
    try { await server.app.close(); } catch { /* server may already be closed */ }
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
