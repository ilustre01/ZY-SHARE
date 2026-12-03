import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { getThumbnailsDir } from '../database/db.ts';

const execFileAsync = promisify(execFile);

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
    const { stdout } = await execFileAsync('ffmpeg', ['-version'], { timeout: 4000 });
    ffmpegAvailable = true;
    ffmpegVersion = stdout.split('\n')[0]?.trim() || 'ffmpeg';
  } catch {
    ffmpegAvailable = false;
  }

  try {
    await execFileAsync('ffprobe', ['-version'], { timeout: 4000 });
    ffprobeAvailable = true;
  } catch {
    ffprobeAvailable = false;
  }

  if (ffmpegAvailable) {
    try {
      const { stdout } = await execFileAsync('ffmpeg', ['-hide_banner', '-encoders'], { timeout: 5000 });
      for (const enc of ['h264_nvenc', 'hevc_nvenc', 'h264_qsv', 'h264_amf', 'h264_vaapi']) {
        if (stdout.includes(enc)) hwEncoders.push(enc);
      }
    } catch {
      // ignore encoder detection failure
    }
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
      'ffprobe',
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
      }>;
    };

    const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
    const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
    const rawTags = parsed.format?.tags || {};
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

  if (mediaType === 'photo') {
    try {
      await execFileAsync(
        'ffmpeg',
        ['-y', '-i', filePath, '-vf', 'scale=480:-2', '-q:v', '4', outPath],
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
        'ffmpeg',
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
