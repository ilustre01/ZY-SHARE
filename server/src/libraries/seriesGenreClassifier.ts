import { findSeriesGenresInText } from '../../../shared/seriesGenres.ts';

/**
 * Uses embedded genre metadata first. When tags are unavailable, it only
 * inspects directory names, not the episode filename, to avoid guessing
 * a genre from a series title.
 */
export function inferSeriesGenres(filePath: string, metadata: Record<string, string> = {}): string[] {
  const embeddedGenreText = Object.entries(metadata)
    .filter(([key, value]) => /genre/i.test(key) && Boolean(value?.trim()))
    .map(([, value]) => value)
    .join(' ');
  const embedded = findSeriesGenresInText(embeddedGenreText);
  if (embedded.length > 0) return embedded;

  const directoryPath = filePath.replace(/\\/g, '/').split('/').slice(0, -1).join(' ');
  return findSeriesGenresInText(directoryPath.replace(/[_.()[\]-]+/g, ' '));
}
