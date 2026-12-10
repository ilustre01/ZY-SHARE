import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isLibraryCategory,
  LIBRARY_CATEGORIES,
  LEGACY_LIBRARY_CATEGORIES,
} from '../../shared/libraryCategories.ts';
import { MOVIE_GENRES } from '../../shared/movieGenres.ts';
import { MUSIC_GENRES, VIDEO_GENRES } from '../../shared/musicVideoGenres.ts';
import { SERIES_GENRES } from '../../shared/seriesGenres.ts';

test('new and manually reclassified libraries expose exactly four canonical categories', () => {
  assert.deepEqual(LIBRARY_CATEGORIES, [
    'Películas',
    'Series',
    'Música',
    'Vídeos musicales',
  ]);
  assert.equal(LIBRARY_CATEGORIES.length, 4);
  for (const category of LIBRARY_CATEGORIES) assert.equal(isLibraryCategory(category), true);
});

test('all five retired category labels are rejected by create and update validation', () => {
  assert.deepEqual(LEGACY_LIBRARY_CATEGORIES, [
    'Anime',
    'Documentales',
    'Vídeos personales',
    'Fotografías',
    'Otras bibliotecas',
  ]);
  for (const category of LEGACY_LIBRARY_CATEGORIES) {
    assert.equal(isLibraryCategory(category), false, category + ' is a legacy label');
  }
});

test('category validation requires exact canonical labels and does not translate another label', () => {
  assert.equal(isLibraryCategory('Música'), true);
  assert.equal(isLibraryCategory('  Música  '), false);
  assert.equal(isLibraryCategory('Peliculas'), false);
  assert.equal(isLibraryCategory('Documental'), false);
});

test('retiring library categories does not remove movie, series, or music genres', () => {
  assert.ok(MOVIE_GENRES.includes('Documental'));
  assert.ok(SERIES_GENRES.includes('Documental'));
  assert.ok(MOVIE_GENRES.includes('Acción'));
  assert.ok(SERIES_GENRES.includes('Animación'));
  assert.ok(MUSIC_GENRES.includes('Trap'));
  assert.ok(VIDEO_GENRES.includes('Trap'));
});
