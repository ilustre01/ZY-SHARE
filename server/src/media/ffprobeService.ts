import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { getThumbnailsDir } from '../database/db.ts';

const execFileAsync = promisify(execFile);

export type SidecarArtworkKind = 'movie' | 'series' | 'season';

const SIDECAR_ARTWORK_NAMES: Record<SidecarArtworkKind, string[]> = {
  movie: [
    'poster.jpg', 'poster.jpeg', 'poster.png', 'poster.webp',
    'cover.jpg', 'cover.jpeg', 'cover.png', 'cover.webp',
    'folder.jpg', 'folder.jpeg', 'folder.png', 'folder.webp',
    'movie.jpg', 'movie.png',
  ],
  series: [
    'poster.jpg', 'poster.jpeg', 'poster.png', 'poster.webp',
    'folder.jpg', 'folder.jpeg', 'folder.png', 'folder.webp',
    'cover.jpg', 'cover.jpeg', 'cover.png', 'cover.webp',
    'series.jpg', 'series.png', 'show.jpg', 'show.png',
    'fanart.jpg', 'fanart.png',
  ],
  season: [
    'season.jpg', 'season.jpeg', 'season.png', 'season.webp',
    'poster.jpg', 'poster.jpeg', 'poster.png', 'poster.webp',
    'folder.jpg', 'folder.jpeg', 'folder.png', 'folder.webp',
    'cover.jpg', 'cover.jpeg', 'cover.png', 'cover.webp',
  ],
};

export function findSidecarArtwork(folderPath: string, kind: SidecarArtworkKind): string | null {
  try {
    const files = fs.readdirSync(folderPath, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .reduce((map, entry) => {
        map.set(entry.name.toLowerCase(), path.join(folderPath, entry.name));
        return map;
      }, new Map<string, string>());

    for (const name of SIDECAR_ARTWORK_NAMES[kind]) {
      const candidate = files.get(name);
      if (!candidate) continue;
      const ext = path.extname(candidate).toLowerCase();
      if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) continue;
      return candidate;
    }
  } catch {
    // An unreadable artwork folder must not stop a media scan.
  }
  return null;
}

export function findMovieArtworkForFile(filePath: string): string | null {
  const folderPath = path.dirname(filePath);
  const stem = path.basename(filePath, path.extname(filePath)).trim().toLocaleLowerCase();
  const extensions = ['.jpg', '.jpeg', '.png', '.webp'];
  try {
    const files = fs.readdirSync(folderPath, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .reduce((map, entry) => {
        map.set(entry.name.toLowerCase(), path.join(folderPath, entry.name));
        return map;
      }, new Map<string, string>());

    const associatedStems = [
      stem + '-poster',
      stem + '_poster',
      stem + ' (poster)',
      stem + '-cover',
      stem + '_cover',
      stem,
    ];
    for (const associatedStem of associatedStems) {
      for (const extension of extensions) {
        const candidate = files.get(associatedStem + extension);
        if (candidate) return candidate;
      }
    }
  } catch {
    // A folder without read permission simply falls back to generic sidecars.
  }
  return findSidecarArtwork(folderPath, 'movie');
}

export async function generatePosterFromImage(sourcePath: string, outputPath: string): Promise<string> {
  const caps = await detectFfmpegCapabilities();
  if (!caps.ffmpegAvailable || !fs.existsSync(sourcePath)) return '';
  try {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    await execFileAsync(
      getFfmpegPath(),
      [
        '-y', '-i', sourcePath, '-frames:v', '1',
        '-vf', 'scale=900:1350:force_original_aspect_ratio=decrease',
        '-q:v', '3', outputPath,
      ],
      { timeout: 20_000, maxBuffer: 2 * 1024 * 1024 }
    );
    return fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0 ? outputPath : '';
  } catch {
    return '';
  }
}

function resolveFfmpegExecutable(name: 'ffmpeg' | 'ffprobe'): string {
  const executable = process.platform === 'win32' ? `${name}.exe` : name;
  const configuredDir = process.env.ZY_FFMPEG_DIR?.trim();
  const candidates = [
    configuredDir ? path.join(configuredDir, executable) : '',
    path.join(process.cwd(), 'runtime', 'ffmpeg', executable),
    path.join(process.cwd(), 'ffmpeg', executable),
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate)) || name;
}

export function getFfmpegPath(): string {
  return resolveFfmpegExecutable('ffmpeg');
}

export interface ProbedMediaInfo {
  durationSec: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec: string;
  bitrate: number;
  container: string;
  metadata: Record<string, string>;
}

let cachedToolsStatus: {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  ffmpegVersion: string;
  hwEncoders: string[];
  checkedAt: number;
} | null = null;

export async function detectFfmpegCapabilities(forceRefresh = false): Promise<{
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  ffmpegVersion: string;
  hwEncoders: string[];
}> {
  if (cachedToolsStatus && !forceRefresh && Date.now() - cachedToolsStatus.checkedAt < 60_000) {
    return cachedToolsStatus;
  }

  let ffmpegAvailable = false;
  let ffprobeAvailable = false;
  let ffmpegVersion = '';
  const hwEncoders: string[] = [];

  try {
    const { stdout } = await execFileAsync(getFfmpegPath(), ['-version'], { timeout: 4000 });
    ffmpegAvailable = true;
    ffmpegVersion = stdout.split('\n')[0]?.trim() || 'ffmpeg';
  } catch {
    ffmpegAvailable = false;
  }

  try {
    await execFileAsync(resolveFfmpegExecutable('ffprobe'), ['-version'], { timeout: 4000 });
    ffprobeAvailable = true;
  } catch {
    ffprobeAvailable = false;
  }

  if (ffmpegAvailable) {
    // An encoder can be compiled into FFmpeg even when this PC has no
    // compatible GPU or driver. Test a real frame before advertising it.
    const encoders = ['h264_nvenc', 'hevc_nvenc', 'h264_qsv', 'h264_amf', 'h264_vaapi'] as const;
    const checks = await Promise.all(encoders.map(async (encoder) => {
      try {
        await execFileAsync(getFfmpegPath(), [
          '-hide_banner', '-loglevel', 'error',
          '-f', 'lavfi', '-i', 'color=c=black:s=128x128:d=0.12',
          '-frames:v', '1', '-an', '-c:v', encoder, '-f', 'null', '-',
        ], { timeout: 7000, maxBuffer: 1024 * 1024 });
        return encoder;
      } catch {
        return null;
      }
    }));
    hwEncoders.push(...checks.filter((encoder): encoder is typeof encoders[number] => Boolean(encoder)));
  }

  cachedToolsStatus = {
    ffmpegAvailable,
    ffprobeAvailable,
    ffmpegVersion,
    hwEncoders,
    checkedAt: Date.now(),
  };
  return cachedToolsStatus;
}

export async function probeMediaFile(filePath: string): Promise<ProbedMediaInfo | null> {
  const caps = await detectFfmpegCapabilities();
  if (!caps.ffprobeAvailable) return null;

  try {
    const { stdout } = await execFileAsync(
      resolveFfmpegExecutable('ffprobe'),
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { timeout: 15_000, maxBuffer: 4 * 1024 * 1024 }
    );
    const parsed = JSON.parse(stdout) as {
      format?: {
        duration?: string;
        bit_rate?: string;
        format_name?: string;
        tags?: Record<string, string>;
      };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        tags?: Record<string, string>;
        disposition?: { attached_pic?: number };
      }>;
    };

    const videoStream = parsed.streams?.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
    const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
    const rawTags = {
      ...(parsed.format?.tags || {}),
      ...(videoStream?.tags || {}),
      ...(audioStream?.tags || {}),
    };
    const metadata: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawTags)) {
      if (typeof v === 'string') {
        metadata[k.toLowerCase()] = v;
      }
    }

    return {
      durationSec: Number(parsed.format?.duration || 0) || 0,
      width: Number(videoStream?.width || 0) || 0,
      height: Number(videoStream?.height || 0) || 0,
      videoCodec: String(videoStream?.codec_name || ''),
      audioCodec: String(audioStream?.codec_name || ''),
      bitrate: Number(parsed.format?.bit_rate || 0) || 0,
      container: String(parsed.format?.format_name || ''),
      metadata,
    };
  } catch {
    return null;
  }
}

export async function generateThumbnailForMedia(
  mediaId: number,
  filePath: string,
  mediaType: string,
  durationSec: number
): Promise<string> {
  const caps = await detectFfmpegCapabilities();
  if (!caps.ffmpegAvailable) return '';

  const thumbsDir = getThumbnailsDir();
  fs.mkdirSync(thumbsDir, { recursive: true });
  const outPath = path.join(thumbsDir, `media_${mediaId}.jpg`);

  if (mediaType === 'movie' || mediaType === 'episode') {
    const artwork = mediaType === 'movie'
      ? findMovieArtworkForFile(filePath)
      : findSidecarArtwork(path.dirname(filePath), 'season');
    if (artwork) {
      // Keep a separate, recognisable file name for auto artwork. Manual
      // poster uploads use "poster_*" and must never be replaced by rescans.
      const automaticPath = path.join(
        thumbsDir,
        (mediaType === 'movie' ? 'auto_movie_' : 'auto_episode_') + mediaId + '.jpg'
      );
      const poster = await generatePosterFromImage(artwork, automaticPath);
      if (poster) return poster;
    }
  }

  if (mediaType === 'photo') {
    try {
      await execFileAsync(
        getFfmpegPath(),
        ['-y', '-i', filePath, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', outPath],
        { timeout: 15_000 }
      );
      return fs.existsSync(outPath) ? outPath : '';
    } catch {
      return '';
    }
  }

  if (mediaType === 'music') {
    const folder = path.dirname(filePath);
    const coverNames = [
      'cover.jpg', 'cover.jpeg', 'cover.png', 'folder.jpg', 'folder.png',
      'front.jpg', 'front.png', 'album.jpg', 'album.png',
    ];
    for (const coverName of coverNames) {
      const coverPath = path.join(folder, coverName);
      if (!fs.existsSync(coverPath)) continue;
      try {
        await execFileAsync(
          getFfmpegPath(),
          ['-y', '-i', coverPath, '-frames:v', '1', '-vf', 'scale=640:640:force_original_aspect_ratio=decrease', '-q:v', '4', outPath],
          { timeout: 12_000 }
        );
        if (fs.existsSync(outPath)) return outPath;
      } catch {
        // Continue to embedded artwork if the sidecar cover is invalid.
      }
    }

    // Most MP3/FLAC/M4A files store album artwork as an attached picture stream.
    try {
      await execFileAsync(
        getFfmpegPath(),
        ['-y', '-i', filePath, '-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=640:640:force_original_aspect_ratio=decrease', '-q:v', '4', outPath],
        { timeout: 15_000 }
      );
      return fs.existsSync(outPath) ? outPath : '';
    } catch {
      // Continue with a waveform poster when the file has no embedded cover art.
    }

    try {
      await execFileAsync(
        getFfmpegPath(),
        ['-y', '-i', filePath, '-filter_complex', 'showwavespic=s=640x640:colors=0x8B5CF6', '-frames:v', '1', '-q:v', '4', outPath],
        { timeout: 15_000 }
      );
      return fs.existsSync(outPath) ? outPath : '';
    } catch {
      return '';
    }
  }

  if (mediaType === 'movie' || mediaType === 'episode' || mediaType === 'video') {
    const seekSec = durationSec > 10 ? Math.min(Math.floor(durationSec * 0.2), 60) : 1;
    try {
      await execFileAsync(
        getFfmpegPath(),
        ['-y', '-ss', String(seekSec), '-i', filePath, '-vframes', '1', '-vf', 'scale=640:-2', '-q:v', '4', outPath],
        { timeout: 20_000 }
      );
      return fs.existsSync(outPath) ? outPath : '';
    } catch {
      return '';
    }
  }

  return '';
}
