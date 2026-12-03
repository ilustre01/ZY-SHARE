import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { parseEpisodeFilename, parseMovieFilename } from '../src/libraries/filenameParser.ts';
import { hashPassword, verifyPassword } from '../src/security/crypto.ts';
import { isPathInsideDirectory } from '../src/security/pathGuard.ts';
import { validateOutboundUrl } from '../src/security/ssrf.ts';
import { convertSrtToVtt, parseHttpRange } from '../src/streaming/rangeStreamer.ts';

test('parseHttpRange parses open, bounded, suffix, and invalid ranges', () => {
  assert.deepEqual(parseHttpRange('bytes=0-99', 1000), {
    valid: true,
    start: 0,
    end: 99,
    chunkSize: 100,
    totalSize: 1000,
  });

  assert.deepEqual(parseHttpRange('bytes=500-', 1000), {
    valid: true,
    start: 500,
    end: 999,
    chunkSize: 500,
    totalSize: 1000,
  });

  assert.deepEqual(parseHttpRange('bytes=-200', 1000), {
    valid: true,
    start: 800,
    end: 999,
    chunkSize: 200,
    totalSize: 1000,
  });

  assert.equal(parseHttpRange('bytes=1500-2000', 1000).valid, false);
  assert.equal(parseHttpRange('bytes=200-100', 1000).valid, false);
});

test('convertSrtToVtt converts timestamps and prepends WEBVTT', () => {
  const srt = `1\n00:00:01,500 --> 00:00:04,250\nHola mundo\n`;
  const vtt = convertSrtToVtt(srt);
  assert.match(vtt, /^WEBVTT/);
  assert.match(vtt, /00:00:01\.500 --> 00:00:04\.250/);
});

test('validateOutboundUrl blocks loopback, link-local metadata, and private IPs unless explicitly authorized', async () => {
  assert.equal((await validateOutboundUrl('http://127.0.0.1:8080/live.m3u8', { skipDnsLookup: true })).allowed, false);
  assert.equal((await validateOutboundUrl('http://169.254.169.254/latest/meta-data', { skipDnsLookup: true })).allowed, false);
  assert.equal((await validateOutboundUrl('http://192.168.1.50/stream.m3u8', { skipDnsLookup: true })).allowed, false);
  assert.equal((await validateOutboundUrl('file:///etc/passwd', { skipDnsLookup: true })).allowed, false);

  const publicCheck = await validateOutboundUrl('https://cdn.example.com/live/main.m3u8', { skipDnsLookup: true });
  assert.equal(publicCheck.allowed, true);

  const authorizedLocal = await validateOutboundUrl('http://192.168.1.50/stream.m3u8', {
    skipDnsLookup: true,
    authorizedLocalHosts: ['192.168.1.50'],
  });
  assert.equal(authorizedLocal.allowed, true);
});

test('isPathInsideDirectory prevents path traversal outside authorized libraries', () => {
  const base = path.resolve('/tmp/zy-media');
  assert.equal(isPathInsideDirectory(path.join(base, 'movies', 'film.mp4'), base), true);
  assert.equal(isPathInsideDirectory(path.resolve('/tmp/zy-media-evil/secret.mp4'), base), false);
  assert.equal(isPathInsideDirectory(path.resolve('/etc/passwd'), base), false);
});

test('filenameParser extracts movie titles, years, and series SxxExx metadata', () => {
  assert.deepEqual(parseMovieFilename('Horizon.Station.2024.1080p.BluRay.x264.mp4'), {
    title: 'Horizon Station',
    year: 2024,
  });

  const ep = parseEpisodeFilename('Cosmos/Season 01/Cosmos.S01E03.El_Universo.mkv');
  assert.ok(ep);
  assert.equal(ep.seriesTitle, 'Cosmos');
  assert.equal(ep.seasonNumber, 1);
  assert.equal(ep.episodeNumber, 3);
  assert.equal(ep.episodeTitle, 'El Universo');
});

test('scrypt password hashing verifies valid passwords and rejects wrong ones', () => {
  const hash = hashPassword('ClaveSegura123');
  assert.equal(verifyPassword('ClaveSegura123', hash), true);
  assert.equal(verifyPassword('OtraClave', hash), false);
});
