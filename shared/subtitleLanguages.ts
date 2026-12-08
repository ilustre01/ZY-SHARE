export interface SubtitleLanguageTrack {
  lang?: string | null;
}

const LANGUAGE_ALIASES: Record<string, string> = {
  spa: 'es', cast: 'es', esp: 'es',
  eng: 'en',
  fre: 'fr', fra: 'fr',
  ger: 'de', deu: 'de',
  ita: 'it',
  por: 'pt',
  dut: 'nl', nld: 'nl',
  rus: 'ru',
  jpn: 'ja',
  chi: 'zh', zho: 'zh',
  kor: 'ko',
  ara: 'ar',
};

export function normalizeSubtitleLanguageCode(value: string | null | undefined): string {
  const raw = String(value || '').trim().toLowerCase().replace(/_/g, '-');
  if (!raw || raw === 'default' || raw === 'auto') return '';
  const token = raw.split(/[.-]/, 1)[0] || '';
  return LANGUAGE_ALIASES[token] || token;
}

/**
 * Selects the best local sidecar subtitle for playback.
 * The configured language wins; otherwise an unlabelled exact-name track
 * wins, followed by the first exact-name language track.
 */
export function choosePreferredSubtitleIndex(
  tracks: readonly SubtitleLanguageTrack[],
  preferredLanguage = 'es',
): number | null {
  if (tracks.length === 0) return null;
  const preferred = normalizeSubtitleLanguageCode(preferredLanguage);
  if (preferred) {
    const preferredIndex = tracks.findIndex(
      (track) => normalizeSubtitleLanguageCode(track.lang) === preferred,
    );
    if (preferredIndex >= 0) return preferredIndex;
  }
  const defaultIndex = tracks.findIndex((track) => !normalizeSubtitleLanguageCode(track.lang));
  return defaultIndex >= 0 ? defaultIndex : 0;
}
