import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { getDataDir } from '../database/db.ts';
import { getFfmpegPath } from '../media/ffprobeService.ts';
import { convertSrtToVtt } from './rangeStreamer.ts';

const execFileAsync = promisify(execFile);
const MAX_SUBTITLE_BYTES = 16 * 1024 * 1024;

function ensureWebVtt(content: string): string {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  return /^WEBVTT(?:\s|$)/i.test(normalized) ? normalized + '\n' : 'WEBVTT\n\n' + normalized + '\n';
}

/**
 * Convert external sidecar subtitles into browser-native WebVTT and cache the
 * result outside the media library. Original SRT/ASS/SSA/VTT files are read-only.
 */
export async function convertSubtitleFileToVtt(filePath: string): Promise<string> {
  const stat = await fs.stat(filePath);
  if (!stat.isFile() || stat.size > MAX_SUBTITLE_BYTES) {
    throw new Error('El archivo de subtítulos no es válido o supera 16 MB');
  }

  const extension = path.extname(filePath).toLowerCase();
  if (!['.srt', '.vtt', '.ass', '.ssa'].includes(extension)) {
    throw new Error('Formato de subtítulos no compatible');
  }

  const identity = [
    process.platform === 'win32' ? path.resolve(filePath).toLowerCase() : path.resolve(filePath),
    String(stat.mtimeMs),
    String(stat.size),
  ].join('|');
  const cacheName = createHash('sha256').update(identity).digest('hex') + '.vtt';
  const cacheDir = path.join(getDataDir(), 'subtitle-cache');
  const cachePath = path.join(cacheDir, cacheName);

  try {
    return await fs.readFile(cachePath, 'utf8');
  } catch {
    // Cache miss: convert the source once and persist the WebVTT copy.
  }

  const source = extension === '.vtt' || extension === '.srt'
    ? await fs.readFile(filePath, 'utf8')
    : '';

  let vtt: string;
  if (extension === '.vtt') {
    vtt = ensureWebVtt(source);
  } else if (extension === '.srt') {
    vtt = ensureWebVtt(convertSrtToVtt(source));
  } else {
    const { stdout } = await execFileAsync(
      getFfmpegPath(),
      ['-hide_banner', '-loglevel', 'error', '-i', filePath, '-map', '0:s:0', '-c:s', 'webvtt', '-f', 'webvtt', 'pipe:1'],
      { timeout: 20_000, maxBuffer: MAX_SUBTITLE_BYTES, encoding: 'utf8' },
    );
    vtt = ensureWebVtt(String(stdout || ''));
  }

  await fs.mkdir(cacheDir, { recursive: true });
  const tempPath = cachePath + '.' + randomUUID() + '.tmp';
  await fs.writeFile(tempPath, vtt, 'utf8');
  await fs.rename(tempPath, cachePath).catch(async (error: unknown) => {
    await fs.rm(tempPath, { force: true }).catch(() => {});
    // A concurrent request may have populated the same immutable cache key.
    try {
      await fs.access(cachePath);
    } catch {
      throw error;
    }
  });
  return vtt;
}
