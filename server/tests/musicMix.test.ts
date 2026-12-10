import assert from 'node:assert/strict';
import test from 'node:test';
import { shuffleMusicTracks } from '../../src/utils/musicMix.ts';

test('music mix shuffles a copy without losing or duplicating tracks', () => {
  const source = [1, 2, 3, 4, 5];
  const shuffled = shuffleMusicTracks(source, () => 0);
  assert.deepEqual(shuffled, [2, 3, 4, 5, 1]);
  assert.deepEqual(source, [1, 2, 3, 4, 5]);
  assert.deepEqual([...shuffled].sort(), source);
});

test('music mix handles empty and single-track selections', () => {
  assert.deepEqual(shuffleMusicTracks([]), []);
  assert.deepEqual(shuffleMusicTracks(['solo']), ['solo']);
});
