export interface ParsedM3UChannel {
  tvgId: string;
  tvgName: string;
  tvgLogo: string;
  groupTitle: string;
  name: string;
  streamUrl: string;
  isHls: boolean;
}

export interface ParsedM3UResult {
  kind: 'channel_list' | 'single_hls_stream';
  channels: ParsedM3UChannel[];
  groups: string[];
}

const KNOWN_CATEGORY_ALIASES: Array<{ match: RegExp; canonical: string }> = [
  { match: /^(nacional|nacionales|local|locales|abierta|tdt)$/i, canonical: 'Nacionales' },
  { match: /^(internacional|internacionales|world|mundo)$/i, canonical: 'Internacionales' },
  { match: /^(noticia|noticias|news|info)$/i, canonical: 'Noticias' },
  { match: /^(deporte|deportes|sports?|futbol|fútbol)$/i, canonical: 'Deportes' },
  { match: /^(pelicula|películas|peliculas|cine|movies?|cinema)$/i, canonical: 'Películas' },
  { match: /^(serie|series|tv shows?)$/i, canonical: 'Series' },
  { match: /^(infantil|infantiles|kids?|niños|animacion|animación)$/i, canonical: 'Infantiles' },
  { match: /^(musica|música|music|radio)$/i, canonical: 'Música' },
  { match: /^(documental|documentales|documentary|ciencia|cultura)$/i, canonical: 'Documentales' },
  { match: /^(entretenimiento|entertainment|variedades|general)$/i, canonical: 'Entretenimiento' },
];

export function normalizeCategoryName(groupTitle: string): string {
  const cleaned = groupTitle.trim();
  if (!cleaned) return 'Otros';
  for (const rule of KNOWN_CATEGORY_ALIASES) {
    if (rule.match.test(cleaned)) {
      return rule.canonical;
    }
  }
  return cleaned;
}

function extractAttr(attrsPart: string, attrName: string): string {
  const regex = new RegExp(`${attrName}\\s*=\\s*"([^"]*)"`, 'i');
  const m = attrsPart.match(regex);
  if (m) return m[1].trim();
  const single = new RegExp(`${attrName}\\s*=\\s*'([^']*)'`, 'i');
  const s = attrsPart.match(single);
  return s ? s[1].trim() : '';
}

function isMediaPlaylistSegmentStream(content: string): boolean {
  const hasStreamInf = /#EXT-X-STREAM-INF/i.test(content);
  const hasTargetDuration = /#EXT-X-TARGETDURATION/i.test(content);
  const hasMediaSequence = /#EXT-X-MEDIA-SEQUENCE/i.test(content);
  const hasEndList = /#EXT-X-ENDLIST/i.test(content);
  return hasStreamInf || hasTargetDuration || hasMediaSequence || hasEndList;
}

export function isHlsStreamUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return lower.includes('.m3u8') || lower.includes('format=m3u8') || lower.includes('/hls/');
}

export function parseM3UContent(
  rawContent: string,
  options?: { sourceUrl?: string; fallbackName?: string }
): ParsedM3UResult {
  const content = rawContent.replace(/^\uFEFF/, '').trim();
  if (!content) {
    return { kind: 'channel_list', channels: [], groups: [] };
  }

  // Distinguish an individual HLS M3U8 media/master playlist from an M3U channel directory
  if (isMediaPlaylistSegmentStream(content) && options?.sourceUrl) {
    const channelName = (options.fallbackName || 'Transmisión HLS').trim();
    return {
      kind: 'single_hls_stream',
      channels: [
        {
          tvgId: '',
          tvgName: channelName,
          tvgLogo: '',
          groupTitle: 'Otros',
          name: channelName,
          streamUrl: options.sourceUrl,
          isHls: true,
        },
      ],
      groups: ['Otros'],
    };
  }

  const lines = content.split(/\r?\n/).map((l) => l.trim());
  const channels: ParsedM3UChannel[] = [];
  const groupsSet = new Set<string>();

  let pendingMeta: {
    tvgId: string;
    tvgName: string;
    tvgLogo: string;
    groupTitle: string;
    name: string;
  } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;

    if (line.startsWith('#EXTM3U')) {
      continue;
    }

    if (line.startsWith('#EXTGRP:')) {
      if (pendingMeta) {
        const grp = normalizeCategoryName(line.slice('#EXTGRP:'.length));
        if (grp) pendingMeta.groupTitle = grp;
      }
      continue;
    }

    if (line.startsWith('#EXTINF:')) {
      const rest = line.slice('#EXTINF:'.length);
      const commaIdx = rest.indexOf(',');
      const attrsPart = commaIdx >= 0 ? rest.slice(0, commaIdx) : rest;
      const displayName = commaIdx >= 0 ? rest.slice(commaIdx + 1).trim() : '';

      const tvgId = extractAttr(attrsPart, 'tvg-id');
      const tvgName = extractAttr(attrsPart, 'tvg-name');
      const tvgLogo = extractAttr(attrsPart, 'tvg-logo');
      const rawGroup = extractAttr(attrsPart, 'group-title');
      const groupTitle = normalizeCategoryName(rawGroup || 'Otros');
      const name = displayName || tvgName || 'Canal sin nombre';

      pendingMeta = {
        tvgId,
        tvgName: tvgName || name,
        tvgLogo,
        groupTitle,
        name,
      };
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    // Stream URL line
    if (/^https?:\/\//i.test(line)) {
      const meta = pendingMeta || {
        tvgId: '',
        tvgName: `Canal ${channels.length + 1}`,
        tvgLogo: '',
        groupTitle: 'Otros',
        name: `Canal ${channels.length + 1}`,
      };
      groupsSet.add(meta.groupTitle);
      channels.push({
        tvgId: meta.tvgId,
        tvgName: meta.tvgName,
        tvgLogo: meta.tvgLogo,
        groupTitle: meta.groupTitle,
        name: meta.name,
        streamUrl: line,
        isHls: isHlsStreamUrl(line),
      });
      pendingMeta = null;
    } else {
      pendingMeta = null;
    }
  }

  return {
    kind: 'channel_list',
    channels,
    groups: Array.from(groupsSet),
  };
}
