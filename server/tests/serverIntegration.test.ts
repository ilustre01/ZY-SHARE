import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createZyShareServer } from '../src/app.ts';
import { waitForProbeQueue } from '../src/libraries/libraryScanner.ts';

test('ZY SHARE end-to-end server integration: auth, library scan, HTTP 206 Range, M3U, and session revocation', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zy-share-test-'));
  const mediaDir = path.join(tempRoot, 'movies');
  fs.mkdirSync(mediaDir, { recursive: true });

  // Generate a real 2-second MP4 file and SRT subtitle using ffmpeg
  const sampleMp4 = path.join(mediaDir, 'Prueba.Local.2026.mp4');
  const sampleSrt = path.join(mediaDir, 'Prueba.Local.2026.es.srt');
  execFileSync('ffmpeg', [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=blue:s=320x240:d=2',
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=44100:cl=mono',
    '-t',
    '2',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    sampleMp4,
  ]);
  fs.writeFileSync(sampleSrt, '1\n00:00:00,100 --> 00:00:01,500\nSubtitulo de prueba\n', 'utf8');

  const dbPath = path.join(tempRoot, 'test.db');
  const { app } = await createZyShareServer({ port: 0, dbPath, disableVite: true });
  await app.listen({ port: 0, host: '127.0.0.1' });

  try {
    const addr = app.server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // 1. Auth status before setup
    const st1 = await fetch(`${baseUrl}/api/auth/status`).then((r) => r.json());
    assert.equal(st1.initialized, false);

    // 2. Unauthenticated access rejected
    const unauth = await fetch(`${baseUrl}/api/libraries`);
    assert.equal(unauth.status, 401);

    // 3. First-run admin setup
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        displayName: 'Admin Test',
        password: 'Password123!',
      }),
    }).then((r) => r.json());
    assert.ok(setupRes.token);
    assert.ok(setupRes.streamTicket);
    assert.equal(setupRes.user.roleName, 'Administrador');

    const headers = {
      Authorization: `Bearer ${setupRes.token}`,
      'Content-Type': 'application/json',
    };

    // 4. Create library and scan real MP4 + SRT
    const libRes = await fetch(`${baseUrl}/api/libraries`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Cine de Prueba',
        category: 'Películas',
        folderPath: mediaDir,
      }),
    }).then((r) => r.json());
    assert.equal(libRes.scan.addedFiles, 1);

    // 5. Verify movie catalog entry
    const moviesRes = await fetch(`${baseUrl}/api/catalog/movies`, { headers }).then((r) => r.json());
    assert.equal(moviesRes.movies.length, 1);
    assert.equal(moviesRes.movies[0].title, 'Prueba Local');
    const mediaId = moviesRes.movies[0].media_file_id;

    // 6. Test HTTP 206 Partial Content streaming
    const rangeRes = await fetch(`${baseUrl}/api/stream/${mediaId}?st=${encodeURIComponent(setupRes.streamTicket)}`, {
      headers: { Range: 'bytes=0-1023' },
    });
    assert.equal(rangeRes.status, 206);
    assert.ok(rangeRes.headers.get('content-range')?.startsWith('bytes 0-1023/'));
    assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
    const buf = await rangeRes.arrayBuffer();
    assert.equal(buf.byteLength, 1024);

    // 7. Verify that FFmpeg emits a browser-friendly H.264/yuv420p MP4 stream.
    const transcodedVideo = await fetch(
      `${baseUrl}/api/stream/${mediaId}?mode=transcode&quality=360p&st=${encodeURIComponent(setupRes.streamTicket)}`
    );
    assert.equal(transcodedVideo.status, 200);
    assert.match(transcodedVideo.headers.get('content-type') || '', /video\/mp4/i);
    const transcodedVideoPath = path.join(tempRoot, 'transcoded-video.mp4');
    fs.writeFileSync(transcodedVideoPath, Buffer.from(await transcodedVideo.arrayBuffer()));
    const videoProbe = JSON.parse(execFileSync('ffprobe', [
      '-v', 'error', '-show_entries', 'stream=codec_name,pix_fmt',
      '-of', 'json', transcodedVideoPath,
    ], { encoding: 'utf8' }));
    const transcodedVideoStream = videoProbe.streams.find((stream: { codec_name?: string }) => stream.codec_name === 'h264');
    assert.ok(transcodedVideoStream, 'transcoded video must use H.264');
    assert.equal(transcodedVideoStream.pix_fmt, 'yuv420p');

    // 8. Convert a lossless audio file to MP3 when the browser cannot play it directly.
    const musicDir = path.join(tempRoot, 'music');
    fs.mkdirSync(musicDir, { recursive: true });
    const sampleFlac = path.join(musicDir, 'Prueba.Audio.flac');
    execFileSync('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=1',
      '-c:a', 'flac', sampleFlac,
    ]);
    const musicLibrary = await fetch(`${baseUrl}/api/libraries`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Música de prueba', category: 'Música', folderPath: musicDir }),
    }).then((r) => r.json());
    assert.equal(musicLibrary.scan.addedFiles, 1);
    const musicCatalog = await fetch(`${baseUrl}/api/catalog/media?type=music`, { headers }).then((r) => r.json());
    assert.equal(musicCatalog.items.length, 1);
    const musicId = musicCatalog.items[0].id;
    const transcodedAudio = await fetch(
      `${baseUrl}/api/stream/${musicId}?mode=transcode&quality=360p&st=${encodeURIComponent(setupRes.streamTicket)}`
    );
    assert.equal(transcodedAudio.status, 200);
    assert.match(transcodedAudio.headers.get('content-type') || '', /audio\/mpeg/i);
    const transcodedAudioPath = path.join(tempRoot, 'transcoded-audio.mp3');
    fs.writeFileSync(transcodedAudioPath, Buffer.from(await transcodedAudio.arrayBuffer()));
    const audioProbe = JSON.parse(execFileSync('ffprobe', [
      '-v', 'error', '-show_entries', 'stream=codec_name',
      '-of', 'json', transcodedAudioPath,
    ], { encoding: 'utf8' }));
    assert.ok(audioProbe.streams.some((stream: { codec_name?: string }) => stream.codec_name === 'mp3'));

    // Catalogue pagination must expose every registered track without stopping
    // at the first page, while keeping a stable, duplicate-free order.
    fs.copyFileSync(sampleFlac, path.join(musicDir, 'Segundo.Audio.flac'));
    const rescanMusic = await fetch(`${baseUrl}/api/libraries/${musicLibrary.library.id}/scan`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(rescanMusic.status, 200);
    const musicPageOne = await fetch(`${baseUrl}/api/catalog/media?type=music&limit=1&page=1`, { headers }).then((r) => r.json());
    const musicPageTwo = await fetch(`${baseUrl}/api/catalog/media?type=music&limit=1&page=2`, { headers }).then((r) => r.json());
    assert.equal(musicPageOne.total, 2);
    assert.equal(musicPageTwo.total, 2);
    assert.equal(musicPageOne.items.length, 1);
    assert.equal(musicPageTwo.items.length, 1);
    assert.notEqual(musicPageOne.items[0].id, musicPageTwo.items[0].id,
      'different pages must not repeat the same media row');

    // 9. Test SRT -> WebVTT subtitle conversion endpoint
    const subRes = await fetch(
      `${baseUrl}/api/media/${mediaId}/subtitles/0?st=${encodeURIComponent(setupRes.streamTicket)}`
    );
    assert.equal(subRes.status, 200);
    const subText = await subRes.text();
    assert.match(subText, /^WEBVTT/);

    // 10. Test M3U playlist import
    const plRes = await fetch(`${baseUrl}/api/livetv/playlists`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Lista Prueba',
        sourceType: 'pasted',
        rawContent: '#EXTM3U\n#EXTINF:-1 group-title="Noticias",Canal Prueba\nhttps://example.com/live.m3u8',
      }),
    }).then((r) => r.json());
    assert.equal(plRes.playlist.channelCount, 1);

    // Imported channels are private until the administrator explicitly publishes them.
    const hiddenChannels = await fetch(`${baseUrl}/api/livetv/channels`, { headers }).then((r) => r.json());
    assert.equal(hiddenChannels.channels.length, 0);
    const adminChannels = await fetch(`${baseUrl}/api/livetv/channels?includeInactive=1`, { headers }).then((r) => r.json());
    assert.equal(adminChannels.channels.length, 1);
    assert.equal(adminChannels.channels[0].is_published, 0);
    await fetch(`${baseUrl}/api/livetv/channels/${adminChannels.channels[0].id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ isPublished: true }),
    });
    const publishedChannels = await fetch(`${baseUrl}/api/livetv/channels`, { headers }).then((r) => r.json());
    assert.equal(publishedChannels.channels.length, 1);
    assert.equal(publishedChannels.channels[0].is_published, 1);

    // A playlist refresh must retain the administrator's per-channel publication choice.
    await fetch(`${baseUrl}/api/livetv/playlists/${plRes.playlist.id}/refresh`, {
      method: 'POST',
      headers,
    });
    const refreshedChannels = await fetch(`${baseUrl}/api/livetv/channels`, { headers }).then((r) => r.json());
    assert.equal(refreshedChannels.channels.length, 1);
    assert.equal(refreshedChannels.channels[0].is_published, 1);

    // 11. Series are classified once, while each season/episode remains grouped under one show.
    const seriesDir = path.join(tempRoot, 'series-library');
    const dramaDir = path.join(seriesDir, 'Drama');
    fs.mkdirSync(dramaDir, { recursive: true });
    fs.copyFileSync(sampleMp4, path.join(dramaDir, 'Show.Prueba.S01E01.mp4'));
    fs.copyFileSync(sampleMp4, path.join(dramaDir, 'Show.Prueba.S01E02.mp4'));
    const seriesLibrary = await fetch(`${baseUrl}/api/libraries`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Series de prueba', category: 'Series', folderPath: seriesDir }),
    }).then((r) => r.json());
    assert.equal(seriesLibrary.scan.addedFiles, 2);
    await waitForProbeQueue();

    const seriesCatalog = await fetch(`${baseUrl}/api/catalog/series`, { headers }).then((r) => r.json());
    assert.equal(seriesCatalog.series.length, 1, 'two episodes must create only one series record');
    assert.equal(seriesCatalog.series[0].title, 'Show Prueba');
    assert.equal(seriesCatalog.series[0].episode_count, 2);
    assert.deepEqual(JSON.parse(seriesCatalog.series[0].genres_json), ['Drama']);

    // Admins can manually correct automatic series genres, and later scans preserve the choice.
    await fetch(`${baseUrl}/api/catalog/series/${seriesCatalog.series[0].id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ genres: ['Comedia'] }),
    });
    const manuallyCategorized = await fetch(`${baseUrl}/api/catalog/series`, { headers }).then((r) => r.json());
    assert.deepEqual(JSON.parse(manuallyCategorized.series[0].genres_json), ['Comedia']);

    // 12. Photo-library images must not leak into the home media rows.
    const photosDir = path.join(tempRoot, 'photos-library');
    fs.mkdirSync(photosDir, { recursive: true });
    const samplePhoto = path.join(photosDir, 'folder.jpg');
    execFileSync('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x64:d=0.1',
      '-frames:v', '1', samplePhoto,
    ]);
    const photoLibrary = await fetch(`${baseUrl}/api/libraries`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Fotos de prueba', category: 'Fotografías', folderPath: photosDir }),
    }).then((r) => r.json());
    assert.equal(photoLibrary.scan.addedFiles, 1);

    const homeBeforeRescan = await fetch(`${baseUrl}/api/catalog/home`, { headers }).then((r) => r.json());
    assert.ok(homeBeforeRescan.recentCatalogItems.some((item: { item_type: string; title: string }) => item.item_type === 'movie' && item.title === 'Prueba Local'));
    assert.ok(homeBeforeRescan.recentCatalogItems.some((item: { item_type: string; title: string }) => item.item_type === 'series' && item.title === 'Show Prueba'));
    assert.equal(homeBeforeRescan.recentCatalogItems.filter((item: { item_type: string }) => item.item_type === 'series').length, 1);
    for (const section of ['recentlyAdded', 'mostPlayed', 'recommendations'] as const) {
      assert.ok(homeBeforeRescan[section].every((item: { media_type: string }) => item.media_type !== 'photo'),
        `${section} must exclude photo files`);
    }
    const originalSeriesAddedAt = homeBeforeRescan.recentCatalogItems.find(
      (item: { item_type: string; title: string }) => item.item_type === 'series' && item.title === 'Show Prueba'
    ).added_at;

    // A normal rescan must keep the series creation time and must not create duplicate cards.
    await fetch(`${baseUrl}/api/libraries/${seriesLibrary.library.id}/scan`, { method: 'POST', headers, body: JSON.stringify({}) });
    await waitForProbeQueue();
    const homeAfterRescan = await fetch(`${baseUrl}/api/catalog/home`, { headers }).then((r) => r.json());
    const seriesRecentAfterRescan = homeAfterRescan.recentCatalogItems.filter(
      (item: { item_type: string; title: string }) => item.item_type === 'series' && item.title === 'Show Prueba'
    );
    assert.equal(seriesRecentAfterRescan.length, 1);
    assert.equal(seriesRecentAfterRescan[0].added_at, originalSeriesAddedAt);
    const seriesAfterRescan = await fetch(`${baseUrl}/api/catalog/series`, { headers }).then((r) => r.json());
    assert.deepEqual(JSON.parse(seriesAfterRescan.series[0].genres_json), ['Comedia']);

    // Adding a different show to the same source is detected as new content.
    const comedyDir = path.join(seriesDir, 'Comedia');
    fs.mkdirSync(comedyDir, { recursive: true });
    fs.copyFileSync(sampleMp4, path.join(comedyDir, 'Otra.Serie.S01E01.mp4'));
    const newShowScanResponse = await fetch(`${baseUrl}/api/libraries/${seriesLibrary.library.id}/scan`, { method: 'POST', headers, body: JSON.stringify({}) });
    const newShowScanText = await newShowScanResponse.text();
    assert.equal(newShowScanResponse.status, 200, newShowScanText);
    const newShowScan = JSON.parse(newShowScanText) as { scan: { addedFiles: number } };
    assert.equal(newShowScan.scan.addedFiles, 1, 'the newly added episode must be found during the rescan');
    await waitForProbeQueue();
    const seriesAfterNewShow = await fetch(`${baseUrl}/api/catalog/series`, { headers }).then((r) => r.json());
    const autoCategorizedNewShow = seriesAfterNewShow.series.find((series: { title: string }) => series.title === 'Otra Serie');
    assert.ok(autoCategorizedNewShow, 'the new episode must create a series catalog record');
    const homeAfterNewShow = await fetch(`${baseUrl}/api/catalog/home`, { headers }).then((r) => r.json());
    assert.ok(homeAfterNewShow.recentCatalogItems.some(
      (item: { item_type: string; title: string }) => item.item_type === 'series' && item.title === 'Otra Serie'
    ));
    assert.deepEqual(JSON.parse(autoCategorizedNewShow.genres_json), ['Comedia']);
    assert.equal(
      homeAfterNewShow.recentCatalogItems.filter((item: { item_type: string }) => item.item_type === 'series').length,
      2
    );

    // 13. Test session revocation
    await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${setupRes.token}` },
    });
    const afterLogout = await fetch(`${baseUrl}/api/libraries`, {
      headers: { Authorization: `Bearer ${setupRes.token}` },
    });
    assert.equal(afterLogout.status, 401);
  } finally {
    await waitForProbeQueue();
    await app.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
