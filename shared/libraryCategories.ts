/**
 * Canonical categories available for newly created or manually reclassified
 * media libraries. Persisted legacy labels are intentionally not rewritten:
 * the scanner keeps compatibility with libraries created by older versions.
 */
export const LIBRARY_CATEGORIES = [
  'Películas',
  'Series',
  'Música',
  'Vídeos musicales',
] as const;

export type LibraryCategory = (typeof LIBRARY_CATEGORIES)[number];

export const LEGACY_LIBRARY_CATEGORIES = [
  'Anime',
  'Documentales',
  'Vídeos personales',
  'Fotografías',
  'Otras bibliotecas',
] as const;

export type LegacyLibraryCategory = (typeof LEGACY_LIBRARY_CATEGORIES)[number];

export function isLibraryCategory(value: unknown): value is LibraryCategory {
  return typeof value === 'string' &&
    (LIBRARY_CATEGORIES as readonly string[]).includes(value.trim());
}
