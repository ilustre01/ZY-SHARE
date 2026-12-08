import { findMovieGenresInText } from '../../../shared/movieGenres.ts';

/**
 * Prefer explicit embedded genre tags. When a file has no genre tag, use
 * clearly named folder/file labels as a local, offline fallback.
 */
export function inferMovieGenres(filePath: string, metadata: Record<string, string> = {}): string[] {
  const embeddedGenreText = Object.entries(metadata)
    .filter(([key, value]) => /genre/i.test(key) && Boolean(value?.trim()))
    .map(([, value]) => value)
    .join(' ');

  const embeddedGenres = findMovieGenresInText(embeddedGenreText);
  if (embeddedGenres.length > 0) return embeddedGenres;

  return findMovieGenresInText(filePath.replace(/\\/g, '/').replace(/[/_.()[\]-]+/g, ' '));
}
