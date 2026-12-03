import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCategoryName, parseM3UContent } from '../src/playlists/m3uParser.ts';

test('parseM3UContent parses #EXTM3U, #EXTINF attributes, and group-title categories', () => {
  const sample = `#EXTM3U
#EXTINF:-1 tvg-id="news1" tvg-name="Canal Noticias HD" tvg-logo="https://example.com/logo.png" group-title="News",Canal Noticias
https://stream.example.com/live/news.m3u8
#EXTINF:-1 tvg-id="sport1" group-title="Deportes",Deporte Total
https://stream.example.com/live/sport.ts
#EXTINF:-1,Canal Sin Grupo
https://stream.example.com/live/other.m3u8
`;

  const result = parseM3UContent(sample);
  assert.equal(result.kind, 'channel_list');
  assert.equal(result.channels.length, 3);

  assert.equal(result.channels[0].tvgId, 'news1');
  assert.equal(result.channels[0].tvgName, 'Canal Noticias HD');
  assert.equal(result.channels[0].tvgLogo, 'https://example.com/logo.png');
  assert.equal(result.channels[0].groupTitle, 'Noticias');
  assert.equal(result.channels[0].name, 'Canal Noticias');
  assert.equal(result.channels[0].isHls, true);

  assert.equal(result.channels[1].groupTitle, 'Deportes');
  assert.equal(result.channels[1].isHls, false);

  assert.equal(result.channels[2].groupTitle, 'Otros');
});

test('parseM3UContent differentiates single HLS media playlist M3U8 from channel list', () => {
  const mediaPlaylist = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:100
#EXTINF:6.0,
segment100.ts
#EXTINF:6.0,
segment101.ts
`;
  const result = parseM3UContent(mediaPlaylist, {
    sourceUrl: 'https://cdn.example.com/live/channel.m3u8',
    fallbackName: 'Canal Directo HLS',
  });

  assert.equal(result.kind, 'single_hls_stream');
  assert.equal(result.channels.length, 1);
  assert.equal(result.channels[0].name, 'Canal Directo HLS');
  assert.equal(result.channels[0].streamUrl, 'https://cdn.example.com/live/channel.m3u8');
  assert.equal(result.channels[0].isHls, true);
});

test('normalizeCategoryName preserves custom categories and maps known aliases', () => {
  assert.equal(normalizeCategoryName('movies'), 'Películas');
  assert.equal(normalizeCategoryName('KIDS'), 'Infantiles');
  assert.equal(normalizeCategoryName('Cine Regional'), 'Cine Regional');
  assert.equal(normalizeCategoryName(''), 'Otros');
});
