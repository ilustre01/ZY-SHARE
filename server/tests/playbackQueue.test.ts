import test from 'node:test';
import assert from 'node:assert/strict';
import { getNextQueueItem, getPreviousQueueItem } from '../../src/player/playbackQueue.ts';
import type { PlaybackQueueItem } from '../../src/types/zy';

const videoQueue: PlaybackQueueItem[] = [
  { id: 101, title: 'Película 1', media_type: 'movie' },
  { id: 102, title: 'Película 2', media_type: 'movie' },
  { id: 103, title: 'Vídeo 3', media_type: 'video' },
];

const musicQueue: PlaybackQueueItem[] = [
  { id: 201, title: 'Canción 01', media_type: 'music' },
  { id: 202, title: 'Canción 02', media_type: 'music' },
  { id: 203, title: 'Canción 03', media_type: 'music' },
];

test('video playback queue advances in the exact collection order', () => {
  assert.equal(getNextQueueItem(videoQueue, 101)?.id, 102);
  assert.equal(getNextQueueItem(videoQueue, 102)?.id, 103);
  assert.equal(getNextQueueItem(videoQueue, 103), null);
  assert.equal(getPreviousQueueItem(videoQueue, 102)?.id, 101);
  assert.equal(getPreviousQueueItem(videoQueue, 101), null);
});

test('music playback queue advances and retreats in album track order', () => {
  assert.equal(getNextQueueItem(musicQueue, 201)?.id, 202);
  assert.equal(getNextQueueItem(musicQueue, 202)?.id, 203);
  assert.equal(getNextQueueItem(musicQueue, 203), null);
  assert.equal(getPreviousQueueItem(musicQueue, 203)?.id, 202);
  assert.equal(getPreviousQueueItem(musicQueue, 201), null);
});

test('series next and previous episode metadata takes priority over the generic queue order', () => {
  const mixedQueue: PlaybackQueueItem[] = [
    { id: 301, title: 'Episodio 1', media_type: 'episode' },
    { id: 399, title: 'Otro elemento', media_type: 'video' },
    { id: 302, title: 'Episodio 2', media_type: 'episode' },
  ];
  assert.equal(getNextQueueItem(mixedQueue, 301, {
    media_file_id: 302,
    title: 'Episodio 2',
    season_number: 1,
    episode_number: 2,
  })?.id, 302);
  assert.equal(getPreviousQueueItem(mixedQueue, 302, {
    media_file_id: 301,
    title: 'Episodio 1',
    season_number: 1,
    episode_number: 1,
  })?.id, 301);
});

test('episode navigation falls back to server-provided episode when it is absent from a stale queue', () => {
  const next = getNextQueueItem([], 401, {
    media_file_id: 402,
    title: 'Temporada 2, episodio 1',
    season_number: 2,
    episode_number: 1,
    thumbnail_path: '/thumbnails/402.jpg',
  });
  assert.deepEqual(next, {
    id: 402,
    title: 'Temporada 2, episodio 1',
    thumbnail_path: '/thumbnails/402.jpg',
    media_type: 'episode',
  });
});
