import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createZyShareServer } from '../src/app.ts';
import { waitForProbeQueue } from '../src/libraries/libraryScanner.ts';
import { initDatabase } from '../src/database/db.ts';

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


  const sampleAss = path.join(mediaDir, 'Prueba.Local.2026.en.ass');
  fs.writeFileSync(sampleAss, [
    '[Script Info]',
    'Title: Subtitle conversion test',
    'ScriptType: v4.00+',
    'PlayResX: 320',
    'PlayResY: 240',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,1,0,2,10,10,10,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:00.10,0:00:01.50,Default,,0,0,0,,ASS subtitle conversion works',
    '',
  ].join('\n'), 'utf8');
  const sampleVtt = path.join(mediaDir, 'Prueba.Local.2026.fr.vtt');
  fs.writeFileSync(sampleVtt, 'WEBVTT\n\n00:00:00.100 --> 00:00:01.500\nVTT subtitle\n', 'utf8');

  const previousDataDir = process.env.ZY_DATA_DIR;
  process.env.ZY_DATA_DIR = path.join(tempRoot, 'data');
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

    // New libraries may only use the four canonical categories.
    const retiredLibraryCategories = [
      'Anime', 'Documentales', 'Vídeos personales', 'Fotografías', 'Otras bibliotecas',
    ];
    for (const category of retiredLibraryCategories) {
      const rejected = await fetch(`${baseUrl}/api/libraries`, {
        method: 'POST', headers,
        body: JSON.stringify({ name: 'Categoría retirada ' + category, category, folderPath: mediaDir }),
      });
      assert.equal(rejected.status, 400, category + ' must no longer be accepted for new libraries');
    }

    const malformedCategory = await fetch(`${baseUrl}/api/libraries`, {
      method: 'POST', headers,
      body: JSON.stringify({ name: 'Categoría incorrecta', category: 123, folderPath: mediaDir }),
    });
    assert.equal(malformedCategory.status, 400, 'non-string category values must be rejected safely');

    // Legacy category rows are seeded directly to emulate an installation
    // upgraded from an older release. Their labels, paths and sources remain
    // unchanged until an administrator explicitly selects a supported type.
    const createLegacyLibrary = (name: string, category: string, folderPath: string): number => {
      const legacyDb = initDatabase(dbPath);
      try {
        const created = legacyDb.prepare(
          'INSERT INTO Libraries (name, category, folder_path) VALUES (?, ?, ?)'
        ).run(name, category, folderPath);
        const libraryId = Number(created.lastInsertRowid);
        legacyDb.prepare(
          'INSERT INTO MediaSources (library_id, name, folder_path) VALUES (?, ?, ?)'
        ).run(libraryId, path.basename(folderPath) || name, folderPath);
        return libraryId;
      } finally {
        legacyDb.close();
      }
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
    const indexedMovieSubtitles = JSON.parse(moviesRes.movies[0].subtitles_json) as Array<{ path: string; lang: string }>;
    const srtIndex = indexedMovieSubtitles.findIndex((track) => track.path === sampleSrt);
    const assIndex = indexedMovieSubtitles.findIndex((track) => track.path === sampleAss);
    const vttIndex = indexedMovieSubtitles.findIndex((track) => track.path === sampleVtt);
    assert.deepEqual(indexedMovieSubtitles.map((track) => track.lang).sort(), ['en', 'es', 'fr']);
    assert.ok(srtIndex >= 0 && assIndex >= 0 && vttIndex >= 0,
      'SRT, ASS and VTT sidecars with exact stems must be indexed');

    const initialMediaDetail = await fetch(`${baseUrl}/api/catalog/media/${mediaId}`, { headers }).then((r) => r.json());
    assert.equal(initialMediaDetail.preferredSubtitleLanguage, 'es');
    const preferenceUpdate = await fetch(`${baseUrl}/api/auth/preferences`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ preferences: { preferredSubtitleLanguage: 'en' } }),
    });
    assert.equal(preferenceUpdate.status, 200);
    const updatedMediaDetail = await fetch(`${baseUrl}/api/catalog/media/${mediaId}`, { headers }).then((r) => r.json());
    assert.equal(updatedMediaDetail.preferredSubtitleLanguage, 'en');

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

    // 9. SRT, ASS and VTT sidecars are all served as browser-native WebVTT.
    const srtResponse = await fetch(
      `${baseUrl}/api/media/${mediaId}/subtitles/${srtIndex}?st=${encodeURIComponent(setupRes.streamTicket)}`
    );
    assert.equal(srtResponse.status, 200);
    assert.match(await srtResponse.text(), /^WEBVTT/);

    const assResponse = await fetch(
      `${baseUrl}/api/media/${mediaId}/subtitles/${assIndex}?st=${encodeURIComponent(setupRes.streamTicket)}`
    );
    assert.equal(assResponse.status, 200);
    const assVtt = await assResponse.text();
    assert.match(assVtt, /^WEBVTT/);
    assert.match(assVtt, /ASS subtitle conversion works/);

    const vttResponse = await fetch(
      `${baseUrl}/api/media/${mediaId}/subtitles/${vttIndex}?st=${encodeURIComponent(setupRes.streamTicket)}`
    );
    assert.equal(vttResponse.status, 200);
    assert.match(await vttResponse.text(), /VTT subtitle/);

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
    fs.writeFileSync(path.join(dramaDir, 'Show.Prueba.S01E01.es.srt'), '1\n00:00:00,100 --> 00:00:01,500\nSubtitulo episodio uno\n', 'utf8');
    fs.writeFileSync(path.join(dramaDir, 'Show.Prueba.S01E02.en.srt'), '1\n00:00:00,100 --> 00:00:01,500\nEpisode two subtitle\n', 'utf8');
    const seasonTwoDir = path.join(dramaDir, 'Season 02');
    fs.mkdirSync(seasonTwoDir, { recursive: true });
    fs.copyFileSync(sampleMp4, path.join(seasonTwoDir, 'Show.Prueba.S02E01.mp4'));
    fs.writeFileSync(path.join(seasonTwoDir, 'Show.Prueba.S02E01.spa.srt'), '1\n00:00:00,100 --> 00:00:01,500\nSubtitulo temporada dos\n', 'utf8');
    const seriesLibrary = await fetch(`${baseUrl}/api/libraries`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Series de prueba', category: 'Series', folderPath: seriesDir }),
    }).then((r) => r.json());
    assert.equal(seriesLibrary.scan.addedFiles, 3);
    await waitForProbeQueue();

    const seriesCatalog = await fetch(`${baseUrl}/api/catalog/series`, { headers }).then((r) => r.json());
    assert.equal(seriesCatalog.series.length, 1, 'two episodes must create only one series record');
    assert.equal(seriesCatalog.series[0].title, 'Show Prueba');
    assert.equal(seriesCatalog.series[0].episode_count, 3);
    assert.deepEqual(JSON.parse(seriesCatalog.series[0].genres_json), ['Drama']);
    assert.equal(seriesCatalog.series[0].season_count, 2);

    // Every episode carries only its own matching subtitle, including a second season.
    const seriesDetail = await fetch(`${baseUrl}/api/catalog/series/${seriesCatalog.series[0].id}`, { headers }).then((r) => r.json());
    const episodeIds = seriesDetail.episodes as Array<{ media_file_id: number; season_number: number; episode_number: number }>;
    assert.equal(episodeIds.length, 3);
    const episodeOne = episodeIds.find((episode) => episode.season_number === 1 && episode.episode_number === 1)!;
    const episodeTwo = episodeIds.find((episode) => episode.season_number === 1 && episode.episode_number === 2)!;
    const episodeThree = episodeIds.find((episode) => episode.season_number === 2 && episode.episode_number === 1)!;
    const [episodeOneDetail, episodeTwoDetail, episodeThreeDetail] = await Promise.all(
      [episodeOne, episodeTwo, episodeThree].map((episode) =>
        fetch(`${baseUrl}/api/catalog/media/${episode.media_file_id}`, { headers }).then((r) => r.json())
      )
    );
    const oneTracks = JSON.parse(episodeOneDetail.media.subtitles_json) as Array<{ path: string; lang: string }>;
    const twoTracks = JSON.parse(episodeTwoDetail.media.subtitles_json) as Array<{ path: string; lang: string }>;
    const threeTracks = JSON.parse(episodeThreeDetail.media.subtitles_json) as Array<{ path: string; lang: string }>;
    assert.deepEqual(oneTracks.map((track) => track.lang), ['es']);
    assert.deepEqual(twoTracks.map((track) => track.lang), ['en']);
    assert.deepEqual(threeTracks.map((track) => track.lang), ['es']);
    assert.ok(oneTracks[0].path.endsWith('Show.Prueba.S01E01.es.srt'));
    assert.ok(twoTracks[0].path.endsWith('Show.Prueba.S01E02.en.srt'));
    assert.ok(threeTracks[0].path.endsWith('Show.Prueba.S02E01.spa.srt'));
    assert.equal(episodeOneDetail.nextEpisode.media_file_id, episodeTwo.media_file_id);
    assert.equal(episodeTwoDetail.nextEpisode.media_file_id, episodeThree.media_file_id);

    await fetch(`${baseUrl}/api/auth/preferences`, {
      method: 'PATCH', headers, body: JSON.stringify({ preferences: { preferredSubtitleLanguage: 'es' } }),
    });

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
    const photoLibraryId = createLegacyLibrary('Fotos de prueba', 'Fotografías', photosDir);
    const photoScanResponse = await fetch(`${baseUrl}/api/libraries/${photoLibraryId}/scan`, {
      method: 'POST', headers, body: JSON.stringify({}),
    });
    const photoScanText = await photoScanResponse.text();
    assert.equal(photoScanResponse.status, 200, photoScanText);
    const photoScan = JSON.parse(photoScanText) as { scan: { addedFiles: number } };
    assert.equal(photoScan.scan.addedFiles, 1,
      'existing photo libraries must keep scanning after photo libraries are removed from the selector');

     // The home history is per-user and only includes music and classified music videos.
     const musicVideoDir = path.join(tempRoot, 'music-video-library');
     fs.mkdirSync(musicVideoDir, { recursive: true });
     fs.copyFileSync(sampleMp4, path.join(musicVideoDir, 'Tema.Oficial.mp4'));
     const musicVideoLibrary = await fetch(`${baseUrl}/api/libraries`, {
       method: 'POST', headers,
       body: JSON.stringify({ name: 'Videoclips', category: 'Vídeos musicales', folderPath: musicVideoDir }),
     }).then((r) => r.json());
     assert.equal(musicVideoLibrary.scan.addedFiles, 1);
     const musicVideoCatalog = await fetch(`${baseUrl}/api/catalog/media?type=video&musicVideos=1`, { headers }).then((r) => r.json());
     assert.equal(musicVideoCatalog.items.length, 1);
     const musicVideoId = musicVideoCatalog.items[0].id;

     const personalVideoDir = path.join(tempRoot, 'personal-video-library');
     fs.mkdirSync(personalVideoDir, { recursive: true });
     fs.copyFileSync(sampleMp4, path.join(personalVideoDir, 'Video.Personal.mp4'));
     const personalVideoLibraryId = createLegacyLibrary('Vídeos personales', 'Vídeos personales', personalVideoDir);
     const personalVideoScanResponse = await fetch(`${baseUrl}/api/libraries/${personalVideoLibraryId}/scan`, {
       method: 'POST', headers, body: JSON.stringify({}),
     });
     assert.equal(personalVideoScanResponse.status, 200);
     const personalVideoScan = await personalVideoScanResponse.json() as { scan: { addedFiles: number } };
     assert.equal(personalVideoScan.scan.addedFiles, 1,
       'existing personal-video libraries must continue scanning in compatibility mode');
     const allVideoCatalog = await fetch(`${baseUrl}/api/catalog/media?type=video`, { headers }).then((r) => r.json());
     const personalVideo = allVideoCatalog.items.find((item: { file_name: string }) => item.file_name === 'Video.Personal.mp4');
     assert.ok(personalVideo, 'personal video should remain available in the general catalogue');
     const musicVideoOnlyCatalog = await fetch(`${baseUrl}/api/catalog/media?type=video&musicVideos=1`, { headers }).then((r) => r.json());
     assert.equal(musicVideoOnlyCatalog.items.length, 1, 'personal videos must stay out of the music-video catalogue');
     const videoGenres = await fetch(`${baseUrl}/api/catalog/genres?scope=video`, { headers }).then((r) => r.json());
     const noVideoGenre = videoGenres.genres.find((genre: { name: string }) => genre.name === 'Sin género');
     assert.equal(noVideoGenre.media_count, 1, 'only eligible music videos should be counted under Sin género');
      const adminGenreCatalog = await fetch(`${baseUrl}/api/admin/music-genres`, { headers }).then((r) => r.json());
      const adminNoVideoGenre = adminGenreCatalog.genres.find((genre: { scope: string; name: string }) =>
        genre.scope === 'video' && genre.name === 'Sin género');
      assert.equal(adminNoVideoGenre.media_count, 1, 'admin counters must include unclassified music videos');

      // The admin relation editor may find every video, but its pending-video
      // classification queue must exclude unrelated personal videos.
      const allAdminVideoCandidates = await fetch(
        `${baseUrl}/api/admin/music-video-candidates?kind=video`, { headers }
      ).then((r) => r.json());
      const eligibleAdminVideoCandidates = await fetch(
        `${baseUrl}/api/admin/music-video-candidates?kind=video&eligibleOnly=1`, { headers }
      ).then((r) => r.json());
      assert.ok(allAdminVideoCandidates.items.some((item: { id: number }) => item.id === personalVideo.id),
        'manual relation search may include all videos');
      assert.ok(!eligibleAdminVideoCandidates.items.some((item: { id: number }) => item.id === personalVideo.id),
        'pending music-video classification must exclude personal videos');
      assert.ok(eligibleAdminVideoCandidates.items.some((item: { id: number }) => item.id === musicVideoId),
        'music-video library content remains available for classification');

      const videoGenreRows = await fetch(`${baseUrl}/api/catalog/genres?scope=video`, { headers }).then((r) => r.json());
      const reggaetonGenre = videoGenreRows.genres.find((genre: { name: string }) => genre.name === 'Reguetón');
      assert.ok(reggaetonGenre, 'predefined music-video genres must exist');
      const setInitialVideoType = await fetch(`${baseUrl}/api/admin/music-genres/bulk-assign`, {
        method: 'POST', headers,
        body: JSON.stringify({ scope: 'video', mediaIds: [musicVideoId], genreIds: [], videoType: 'Visualizers' }),
      });
      assert.equal(setInitialVideoType.status, 200);
      const genreOnlyUpdate = await fetch(`${baseUrl}/api/admin/music-genres/bulk-assign`, {
        method: 'POST', headers,
        body: JSON.stringify({ scope: 'video', mediaIds: [musicVideoId], genreIds: [reggaetonGenre.id] }),
      });
      assert.equal(genreOnlyUpdate.status, 200);
      const afterGenreOnlyUpdate = await fetch(
        `${baseUrl}/api/catalog/media?type=video&musicVideos=1`, { headers }
      ).then((r) => r.json());
      assert.equal(afterGenreOnlyUpdate.items[0].music_video_type, 'Visualizers',
        'genre-only edits must preserve the existing music-video type');

      const clearVideoType = await fetch(`${baseUrl}/api/admin/music-genres/bulk-assign`, {
        method: 'POST', headers,
        body: JSON.stringify({ scope: 'video', mediaIds: [musicVideoId], genreIds: [reggaetonGenre.id], videoType: '' }),
      });
      assert.equal(clearVideoType.status, 200);
      const afterExplicitTypeClear = await fetch(
        `${baseUrl}/api/catalog/media?type=video&musicVideos=1`, { headers }
      ).then((r) => r.json());
      assert.equal(afterExplicitTypeClear.items[0].music_video_type, '',
        'the administrator can still deliberately clear the video type');

     const homeWithoutPlaybackHistoryResponse = await fetch(`${baseUrl}/api/catalog/home`, { headers });
     assert.equal(homeWithoutPlaybackHistoryResponse.status, 200);
     const homeWithoutPlaybackHistory = await homeWithoutPlaybackHistoryResponse.json() as {
       recentlyPlayedMusicVideos: unknown[];
       sectionErrors: string[];
     };
     assert.deepEqual(homeWithoutPlaybackHistory.recentlyPlayedMusicVideos, [],
       'a user without playback history must receive a normal empty section');
     assert.deepEqual(homeWithoutPlaybackHistory.sectionErrors, [],
       'an empty history must not be reported as a failed Home section');

     for (const id of [musicId, musicVideoId, personalVideo.id]) {
       const progress = await fetch(`${baseUrl}/api/playback/progress`, {
         method: 'POST', headers,
         body: JSON.stringify({ mediaFileId: id, positionSec: 10, durationSec: 90 }),
       });
       assert.equal(progress.status, 200);
     }
      const musicHistory = await fetch(`${baseUrl}/api/user/music-history?type=music`, { headers }).then((r) => r.json());
      const videoHistory = await fetch(`${baseUrl}/api/user/music-history?type=video`, { headers }).then((r) => r.json());
      assert.ok(musicHistory.items.some((item: { id: number }) => item.id === musicId));
      assert.ok(videoHistory.items.some((item: { id: number }) => item.id === musicVideoId));
      assert.ok(videoHistory.items.every((item: { id: number }) => item.id !== personalVideo.id),
        'personal video must never enter music-video history');

    const homeBeforeRescan = await fetch(`${baseUrl}/api/catalog/home`, { headers }).then((r) => r.json());
    assert.ok(homeBeforeRescan.recentCatalogItems.some((item: { item_type: string; title: string }) => item.item_type === 'movie' && item.title === 'Prueba Local'));
    assert.ok(homeBeforeRescan.recentCatalogItems.some((item: { item_type: string; title: string }) => item.item_type === 'series' && item.title === 'Show Prueba'));
    assert.equal(homeBeforeRescan.recentCatalogItems.filter((item: { item_type: string }) => item.item_type === 'series').length, 1);
     assert.deepEqual(
       homeBeforeRescan.recentlyPlayedMusicVideos.map((item: { media_type: string }) => item.media_type).sort(),
       ['music', 'video'],
       'history must expose played music and music videos but never unrelated personal videos',
     );
     assert.ok(homeBeforeRescan.recentlyPlayedMusicVideos.every((item: { id: number }) => item.id !== personalVideo.id));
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

    // Administrators can intentionally reclassify an existing personal-video
    // library as music videos without deleting or reimporting its media rows.
    const classifyPersonalLibraryAsMusicVideo = await fetch(
      `${baseUrl}/api/libraries/${personalVideoLibraryId}`,
      { method: 'PATCH', headers, body: JSON.stringify({ category: 'Vídeos musicales' }) },
    );
    assert.equal(classifyPersonalLibraryAsMusicVideo.status, 200);
    const personalVideoInMusicCatalog = await fetch(
      `${baseUrl}/api/catalog/media?type=video&musicVideos=1`, { headers }
    ).then((r) => r.json());
    assert.ok(personalVideoInMusicCatalog.items.some((item: { id: number }) => item.id === personalVideo.id),
      'changing a personal library to music videos must include its unclassified video records');

    const preservedLegacyDb = initDatabase(dbPath);
    try {
      const preservedLibrary = preservedLegacyDb.prepare(
        'SELECT category, folder_path FROM Libraries WHERE id = ?'
      ).get(personalVideoLibraryId) as { category: string; folder_path: string };
      const preservedMedia = preservedLegacyDb.prepare(
        'SELECT id, file_path FROM MediaFiles WHERE id = ?'
      ).get(personalVideo.id) as { id: number; file_path: string } | undefined;
      assert.equal(preservedLibrary.category, 'Vídeos musicales');
      assert.equal(preservedLibrary.folder_path, personalVideoDir,
        'manual reclassification must not rewrite the original library path');
      assert.equal(preservedMedia?.id, personalVideo.id,
        'manual reclassification must preserve the original media record and ID');
      assert.equal(preservedMedia?.file_path, path.join(personalVideoDir, 'Video.Personal.mp4'));
    } finally {
      preservedLegacyDb.close();
    }

    for (const category of retiredLibraryCategories) {
      const rejectedUpdate = await fetch(
        `${baseUrl}/api/libraries/${personalVideoLibraryId}`,
        { method: 'PATCH', headers, body: JSON.stringify({ category }) },
      );
      assert.equal(rejectedUpdate.status, 400, category + ' must not be reintroduced by the update API');
    }

    const compatibilityDb = initDatabase(dbPath);
    try {
      compatibilityDb.prepare('UPDATE Libraries SET category = ? WHERE id = ?')
        .run('Vídeos personales', personalVideoLibraryId);
    } finally {
      compatibilityDb.close();
    }
    const personalVideoRestoredToPersonal = await fetch(
      `${baseUrl}/api/catalog/media?type=video&musicVideos=1`, { headers }
    ).then((r) => r.json());
    assert.ok(!personalVideoRestoredToPersonal.items.some((item: { id: number }) => item.id === personalVideo.id),
      'an untouched legacy personal-video library remains outside the music-video catalogue');

    // One damaged/legacy table must not turn the entire Home endpoint into a
    // 500. The healthy catalog sections must continue to be returned and the
    // server log must identify the sections that could not be queried.
    const faultInjectionDb = initDatabase(dbPath);
    try {
      faultInjectionDb.exec('DROP TABLE PlaybackHistory');
    } finally {
      faultInjectionDb.close();
    }
    const degradedHomeResponse = await fetch(`${baseUrl}/api/catalog/home`, { headers });
    assert.equal(degradedHomeResponse.status, 200);
    const degradedHome = await degradedHomeResponse.json() as {
      sectionErrors: string[];
      recentCatalogItems: Array<{ title: string }>;
      favorites: unknown[];
    };
    assert.ok(degradedHome.sectionErrors.includes('continueWatching'));
    assert.ok(degradedHome.sectionErrors.includes('recentlyPlayedMusicVideos'));
    assert.ok(degradedHome.sectionErrors.includes('recommendations'));
    assert.ok(degradedHome.recentCatalogItems.some((item) => item.title === 'Otra Serie'),
      'recent movie/series cards must still load when playback history is unavailable');
    assert.ok(Array.isArray(degradedHome.favorites),
      'healthy Home sections must remain present after a separate query fails');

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
    if (previousDataDir === undefined) delete process.env.ZY_DATA_DIR;
    else process.env.ZY_DATA_DIR = previousDataDir;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
