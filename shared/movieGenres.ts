export const MOVIE_GENRES = [
  'Acción',
  'Aventura',
  'Animación',
  'Comedia',
  'Crimen',
  'Documental',
  'Drama',
  'Familia',
  'Fantasía',
  'Historia',
  'Terror',
  'Música',
  'Misterio',
  'Romance',
  'Ciencia ficción',
  'Suspense',
  'Bélica',
  'Western',
  'Musical',
  'Deporte',
] as const;

export type MovieGenre = (typeof MOVIE_GENRES)[number];

const GENRE_ALIASES: Record<MovieGenre, string[]> = {
  'Acción': ['accion', 'action'],
  'Aventura': ['adventure'],
  'Animación': ['animacion', 'animation', 'animated'],
  'Comedia': ['comedy'],
  'Crimen': ['crime', 'criminal'],
  'Documental': ['documentary', 'docudrama'],
  'Drama': ['drama'],
  'Familia': ['family', 'familia'],
  'Fantasía': ['fantasy'],
  'Historia': ['history', 'historical'],
  'Terror': ['horror', 'terror'],
  'Música': ['music', 'musical performance'],
  'Misterio': ['mystery'],
  'Romance': ['romance', 'romantic'],
  'Ciencia ficción': ['science fiction', 'sci fi', 'scifi', 'science-fiction'],
  'Suspense': ['thriller', 'suspense'],
  'Bélica': ['war', 'war film', 'bélica'],
  'Western': ['western'],
  'Musical': ['musical'],
  'Deporte': ['sport', 'sports', 'deporte'],
};

function normalizeGenreText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const ALIAS_LOOKUP = new Map<string, MovieGenre>();
for (const genre of MOVIE_GENRES) {
  ALIAS_LOOKUP.set(normalizeGenreText(genre), genre);
  for (const alias of GENRE_ALIASES[genre]) {
    ALIAS_LOOKUP.set(normalizeGenreText(alias), genre);
  }
}

export function normalizeMovieGenre(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  return ALIAS_LOOKUP.get(normalizeGenreText(trimmed)) || trimmed;
}

/** Detects supported genres in free-form metadata or explicit folder/file labels. */
export function findMovieGenresInText(value: string): MovieGenre[] {
  const normalized = ` ${normalizeGenreText(value)} `;
  return MOVIE_GENRES.filter((genre) => {
    const aliases = [genre, ...GENRE_ALIASES[genre]];
    return aliases.some((alias) => {
      const candidate = normalizeGenreText(alias);
      return candidate.length > 0 && normalized.includes(` ${candidate} `);
    });
  });
}

/** Reads the catalog's JSON genre list and normalizes common English/Spanish names. */
export function parseMovieGenres(genresJson?: string): string[] {
  if (!genresJson) return [];
  try {
    const parsed: unknown = JSON.parse(genresJson);
    if (!Array.isArray(parsed)) return [];
    const genres = parsed
      .filter((value): value is string => typeof value === 'string')
      .flatMap((value) => value.split(/[,;|/&]+/))
      .map(normalizeMovieGenre)
      .filter(Boolean);
    return [...new Set(genres)];
  } catch {
    return [];
  }
}
