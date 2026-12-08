import test from 'node:test';
import assert from 'node:assert/strict';
import { inferMovieGenres } from '../src/libraries/genreClassifier.ts';

test('embedded movie genre tags map English genres to Spanish categories', () => {
  assert.deepEqual(
    inferMovieGenres('/Multimedia/Peliculas/Example.mkv', { genre: 'Action / Adventure' }),
    ['Acción', 'Aventura']
  );
});

test('embedded genre metadata takes priority over folder labels', () => {
  assert.deepEqual(
    inferMovieGenres('/Multimedia/Drama/Example.mkv', { genre: 'Sci-Fi' }),
    ['Ciencia ficción']
  );
});

test('genre folders provide an offline fallback when embedded tags are absent', () => {
  assert.deepEqual(inferMovieGenres('/Multimedia/Comedia/Example.mkv'), ['Comedia']);
});

test('multiple genre tags are normalized and deduplicated', () => {
  assert.deepEqual(
    inferMovieGenres('/Multimedia/Example.mkv', { genre: 'Action, action; Science Fiction' }),
    ['Acción', 'Ciencia ficción']
  );
});

test('unknown titles are not assigned a random genre', () => {
  assert.deepEqual(inferMovieGenres('/Multimedia/Peliculas/Example.mkv', { title: 'Example' }), []);
});
