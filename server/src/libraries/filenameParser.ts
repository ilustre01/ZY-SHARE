import path from 'node:path';

export interface ParsedMovieInfo {
  title: string;
  year: number | null;
}

export interface ParsedEpisodeInfo {
  seriesTitle: string;
  seasonNumber: number;
  episodeNumber: number;
  episodeTitle: string;
  year: number | null;
}

export function cleanMediaTitle(raw: string): string {
  return raw
    .replace(/\b(2160p|1080p|720p|480p|4k|hdr|bluray|bdrip|webrip|web-dl|hdtv|x264|x265|hevc|aac|dts|ac3|remux)\b/gi, '')
    .replace(/[._]+/g, ' ')
    .replace(/[-–]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseMovieFilename(fileName: string): ParsedMovieInfo {
  const base = path.basename(fileName, path.extname(fileName));
  const yearMatch = base.match(/(?:^|[\s._(-])((?:19|20)\d{2})(?:[\s._)-]|$)/);
  const year = yearMatch ? Number(yearMatch[1]) : null;

  let rawTitle = base;
  if (yearMatch && yearMatch.index !== undefined) {
    rawTitle = base.slice(0, yearMatch.index);
  }
  const cleaned = cleanMediaTitle(rawTitle) || cleanMediaTitle(base) || base;
  return { title: cleaned, year };
}

export function parseEpisodeFilename(relativePath: string): ParsedEpisodeInfo | null {
  const normalized = relativePath.replace(/\\/g, '/');
  const segments = normalized.split('/').filter(Boolean);
  const fileName = segments[segments.length - 1] || '';
  const base = path.basename(fileName, path.extname(fileName));

  // Match S01E02, s1e2, or 1x02
  const match = base.match(/^(.*?)[.\s_-]*(?:[Ss](\d{1,2})[Ee](\d{1,3})|(\d{1,2})x(\d{1,3}))(?:[.\s_-]+(.*))?$/);
  if (!match) {
    return null;
  }

  const rawPrefix = match[1] || '';
  const seasonNumber = Number(match[2] ?? match[4]);
  const episodeNumber = Number(match[3] ?? match[5]);
  const rawSuffix = match[6] || '';

  let seriesTitle = cleanMediaTitle(rawPrefix);
  if (!seriesTitle && segments.length >= 2) {
    // Try parent folder if not just "Season 1" / "Temporada 1"
    const parent = segments[segments.length - 2] || '';
    if (/^(season|temporada|s)\s*\d+/i.test(parent) && segments.length >= 3) {
      seriesTitle = cleanMediaTitle(segments[segments.length - 3] || parent);
    } else {
      seriesTitle = cleanMediaTitle(parent);
    }
  }
  if (!seriesTitle) {
    seriesTitle = 'Serie sin título';
  }

  const yearMatch = seriesTitle.match(/((?:19|20)\d{2})/);
  const year = yearMatch ? Number(yearMatch[1]) : null;
  if (yearMatch) {
    seriesTitle = cleanMediaTitle(seriesTitle.replace(yearMatch[0], ''));
  }

  const episodeTitle =
    cleanMediaTitle(rawSuffix) || `Episodio ${String(episodeNumber).padStart(2, '0')}`;

  return {
    seriesTitle,
    seasonNumber,
    episodeNumber,
    episodeTitle,
    year,
  };
}
