export const MUSIC_GENRES = [
  'Pop', 'Rock', 'Hip-Hop', 'Rap', 'Trap', 'Reguetón', 'Dembow', 'Reparto',
  'Dancehall', 'Afrobeat', 'R&B', 'Salsa', 'Bachata', 'Merengue',
  'Música electrónica', 'Techno', 'House', 'Jazz', 'Blues', 'Reggae',
  'Música clásica', 'Instrumental', 'Música cristiana', 'Música romántica',
  'Música latina', 'Otros', 'Sin género',
] as const;

export const VIDEO_GENRES = [
  'Reguetón', 'Trap', 'Dembow', 'Reparto', 'Dancehall', 'Afrobeat', 'Hip-Hop',
  'Rap', 'Pop', 'Rock', 'R&B', 'Salsa', 'Bachata', 'Merengue',
  'Música electrónica', 'House', 'Techno', 'Reggae', 'Jazz', 'Música latina',
  'Música romántica', 'Música cristiana', 'Música instrumental', 'Otros', 'Sin género',
] as const;

export const MUSIC_VIDEO_TYPES = [
  'Videoclips oficiales',
  'Lyric Videos',
  'Visualizers',
  'Audio oficial',
  'Presentaciones en vivo',
  'Conciertos',
  'Sesiones acústicas',
  'Videos de baile',
  'Freestyle',
  'Detrás de cámaras',
] as const;

export type MusicVideoScope = 'music' | 'video';

export interface MusicVideoGenre {
  id: number;
  scope: MusicVideoScope;
  name: string;
  slug: string;
  image_path?: string;
  image_url?: string;
  sort_order: number;
  is_custom: number;
  media_count: number;
}

export function normalizeMusicGenre(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
}

export function parseMusicVideoGenres(value: string | string[] | null | undefined): string[] {
  if (Array.isArray(value)) return [...new Set(value.map(String).map((item) => item.trim()).filter(Boolean))];
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? [...new Set(parsed.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean))]
      : [];
  } catch {
    return [];
  }
}
