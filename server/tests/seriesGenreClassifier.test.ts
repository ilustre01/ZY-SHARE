import test from 'node:test';
import assert from 'node:assert/strict';
import { inferSeriesGenres } from '../src/libraries/seriesGenreClassifier.ts';
import { parseSeriesGenres } from '../../shared/seriesGenres.ts';

test('embedded metadata assigns multiple canonical Spanish genres', () => {
  assert.deepEqual(
    inferSeriesGenres('/Media/Shows/Example/S01E01.mkv', { genre: 'Action / Science Fiction' }),
    ['Acción', 'Ciencia ficción']
  );
});

test('directory names provide a local fallback without guessing from the filename', () => {
  assert.deepEqual(inferSeriesGenres('/Media/Drama/Example S01E01.mkv'), ['Drama']);
  assert.deepEqual(inferSeriesGenres('/Media/Shows/Action Name S01E01.mkv'), []);
});

test('common English and Spanish labels normalize to the series taxonomy', () => {
  assert.deepEqual(parseSeriesGenres('["family", "Sci-Fi", "horror", "Acción"]'), [
    'Familiar', 'Ciencia ficción', 'Terror', 'Acción'
  ]);
});

test('unknown metadata is kept unclassified instead of receiving a random genre', () => {
  assert.deepEqual(inferSeriesGenres('/Media/Shows/Example S01E01.mkv', { title: 'Example' }), []);
});
