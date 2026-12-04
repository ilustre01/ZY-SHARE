import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyReply } from 'fastify';
import { getSetting } from '../database/db.ts';
import { detectFfmpegCapabilities, getFfmpegPath } from '../media/ffprobeService.ts';

export interface ActiveTranscodeJob {
  id: string;
  mediaId: number;
  title: string;
  quality: string;
  hwAccel: string;
  startedAt: string;
  pid: number | undefined;
  process: ChildProcess;
}

const activeJobs = new Map<string, ActiveTranscodeJob>();

export function getTranscodeStatus() {
  return {
    activeCount: activeJobs.size,
    jobs: Array.from(activeJobs.values()).map((j) => ({
      id: j.id,
      mediaId: j.mediaId,
      title: j.title,
      quality: j.quality,
      hwAccel: j.hwAccel,
      startedAt: j.startedAt,
      pid: j.pid,
    })),
  };
}

export function stopTranscodeJob(jobId: string): boolean {
  const job = activeJobs.get(jobId);
  if (!job) return false;
  try {
    job.process.kill('SIGTERM');
  } catch {
    // ignore
  }
  activeJobs.delete(jobId);
  return true;
}

const QUALITY_PROFILES: Record<string, { maxHeight: number; videoBitrate: string; audioBitrate: string }> = {
  '1080p': { maxHeight: 1080, videoBitrate: '5000k', audioBitrate: '192k' },
  '720p': { maxHeight: 720, videoBitrate: '2500k', audioBitrate: '128k' },
  '480p': { maxHeight: 480, videoBitrate: '1200k', audioBitrate: '96k' },
  '360p': { maxHeight: 360, videoBitrate: '700k', audioBitrate: '64k' },
};

export function isBrowserNativelyCompatible(extension: string, videoCodec: string, audioCodec: string): boolean {
  const ext = extension.toLowerCase();
  const vc = videoCodec.toLowerCase();
  const ac = audioCodec.toLowerCase();
  if (ext === '.mp4' || ext === '.m4v') {
    const vOk = !vc || vc === 'h264' || vc === 'avc1' || vc === 'vp9' || vc === 'av1';
    const aOk = !ac || ac === 'aac' || ac === 'mp3' || ac === 'opus';
    return vOk && aOk;
  }
  if (ext === '.webm') {
    return (!vc || vc === 'vp8' || vc === 'vp9' || vc === 'av1') && (!ac || ac === 'opus' || ac === 'vorbis');
  }
  return false;
}

export async function streamTranscodedMedia(
  db: DatabaseSync,
  reply: FastifyReply,
  options: {
    mediaId: number;
    title: string;
    filePath: string;
    quality: string;
    startSec?: number;
    mode?: 'direct_stream' | 'transcode';
  }
): Promise<FastifyReply> {
  const caps = await detectFfmpegCapabilities();
  if (!caps.ffmpegAvailable) {
    return reply.code(503).send({ error: 'FFmpeg no está disponible en el servidor para transcodificación' });
  }

  const maxConcurrent = getSetting<number>(db, 'transcodeMaxConcurrent', 2);
  if (activeJobs.size >= maxConcurrent) {
    return reply.code(429).send({
      error: `Límite máximo de transcodificaciones simultáneas alcanzado (${maxConcurrent})`,
    });
  }

  const hwSetting = getSetting<string>(db, 'transcodeHwAccel', 'auto');
  const profile = QUALITY_PROFILES[options.quality] || QUALITY_PROFILES['720p'];
  let videoEncoder = 'libx264';
  let hwLabel = 'software (libx264)';

  if (options.mode === 'direct_stream') {
    videoEncoder = 'copy';
    hwLabel = 'Direct Stream (remux)';
  } else if (hwSetting !== 'none') {
    if ((hwSetting === 'nvenc' || hwSetting === 'auto') && caps.hwEncoders.includes('h264_nvenc')) {
      videoEncoder = 'h264_nvenc';
      hwLabel = 'NVIDIA NVENC';
    } else if ((hwSetting === 'qsv' || hwSetting === 'auto') && caps.hwEncoders.includes('h264_qsv')) {
      videoEncoder = 'h264_qsv';
      hwLabel = 'Intel QuickSync';
    } else if ((hwSetting === 'amf' || hwSetting === 'auto') && caps.hwEncoders.includes('h264_amf')) {
      videoEncoder = 'h264_amf';
      hwLabel = 'AMD AMF';
    } else if ((hwSetting === 'vaapi' || hwSetting === 'auto') && caps.hwEncoders.includes('h264_vaapi')) {
      videoEncoder = 'h264_vaapi';
      hwLabel = 'VAAPI';
    }
  }

  const args: string[] = ['-hide_banner', '-loglevel', 'error'];
  if (options.startSec && options.startSec > 0) {
    args.push('-ss', String(options.startSec));
  }
  args.push('-i', options.filePath);

  if (videoEncoder === 'copy') {
    args.push('-c:v', 'copy', '-c:a', 'aac', '-b:a', profile.audioBitrate);
  } else {
    args.push(
      '-c:v',
      videoEncoder,
      '-vf',
      `scale=-2:'min(${profile.maxHeight},ih)'`,
      '-b:v',
      profile.videoBitrate,
      '-preset',
      'veryfast',
      '-c:a',
      'aac',
      '-b:a',
      profile.audioBitrate
    );
  }

  args.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');

  const proc = spawn(getFfmpegPath(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const jobId = crypto.randomUUID();
  activeJobs.set(jobId, {
    id: jobId,
    mediaId: options.mediaId,
    title: options.title,
    quality: options.mode === 'direct_stream' ? 'Direct Stream' : options.quality,
    hwAccel: hwLabel,
    startedAt: new Date().toISOString(),
    pid: proc.pid,
    process: proc,
  });

  const cleanup = () => {
    activeJobs.delete(jobId);
    if (!proc.killed) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  };

  proc.on('exit', () => activeJobs.delete(jobId));
  reply.raw.on('close', cleanup);

  reply.header('Content-Type', 'video/mp4');
  reply.header('Cache-Control', 'no-store');
  return reply.send(proc.stdout);
}
