import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isLibraryCategory,
  LIBRARY_CATEGORIES,
  LEGACY_LIBRARY_CATEGORIES,
} from '../../shared/libraryCategories.ts';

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

test('category validation trims whitespace but does not silently translate another label', () => {
  assert.equal(isLibraryCategory('  Música  '), true);
  assert.equal(isLibraryCategory('Peliculas'), false);
  assert.equal(isLibraryCategory('Documental'), false);
});
