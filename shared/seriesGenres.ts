export const SERIES_GENRES = [
  'Acción',
  'Drama',
  'Comedia',
  'Ciencia ficción',
  'Terror',
  'Suspense',
  'Aventura',
  'Fantasía',
  'Romance',
  'Crimen',
  'Documental',
  'Animación',
  'Familiar',
  'Misterio',
] as const;

export type SeriesGenre = (typeof SERIES_GENRES)[number];

const SERIES_GENRE_ALIASES: Record<SeriesGenre, string[]> = {
  'Acción': ['accion', 'action'],
  'Drama': ['drama'],
  'Comedia': ['comedia', 'comedy'],
  'Ciencia ficción': ['science fiction', 'science-fiction', 'sci fi', 'scifi'],
  'Terror': ['horror', 'terror'],
  'Suspense': ['thriller', 'suspense'],
  'Aventura': ['adventure', 'aventura'],
  'Fantasía': ['fantasy', 'fantasia'],
  'Romance': ['romance', 'romantic'],
  'Crimen': ['crime', 'criminal', 'crimen'],
  'Documental': ['documentary', 'documental'],
  'Animación': ['animation', 'animated', 'animacion', 'anime'],
  'Familiar': ['family', 'familia', 'familiar'],
  'Misterio': ['mystery', 'misterio'],
};

function normalizeText(value: string): string {
  return value.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const LOOKUP = new Map<string, SeriesGenre>();
for (const genre of SERIES_GENRES) {
  LOOKUP.set(normalizeText(genre), genre);
  for (const alias of SERIES_GENRE_ALIASES[genre]) LOOKUP.set(normalizeText(alias), genre);
}

export function normalizeSeriesGenre(value: string): string {
  const clean = value.trim();
  return clean ? LOOKUP.get(normalizeText(clean)) || clean : '';
}

export function findSeriesGenresInText(value: string): SeriesGenre[] {
  const normalized = ` ${normalizeText(value)} `;
  return SERIES_GENRES.filter((genre) =>
    [genre, ...SERIES_GENRE_ALIASES[genre]].some((alias) => {
      const token = normalizeText(alias);
      return token.length > 0 && normalized.includes(` ${token} `);
    })
  );
}

export function parseSeriesGenres(genresJson?: string): string[] {
  if (!genresJson) return [];
  try {
    const parsed: unknown = JSON.parse(genresJson);
    if (!Array.isArray(parsed)) return [];
    const genres = parsed
      .filter((value): value is string => typeof value === 'string')
      .flatMap((value) => value.split(/[,;|/&]+/))
      .map(normalizeSeriesGenre)
      .filter(Boolean);
    return [...new Set(genres)];
  } catch {
    return [];
  }
}
