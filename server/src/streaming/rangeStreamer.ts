import fs from 'node:fs';
import type { FastifyReply, FastifyRequest } from 'fastify';

export interface ParsedByteRange {
  valid: boolean;
  start: number;
  end: number;
  chunkSize: number;
  totalSize: number;
}

export function parseHttpRange(rangeHeader: string, totalSize: number): ParsedByteRange {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=') || totalSize <= 0) {
    return { valid: false, start: 0, end: 0, chunkSize: 0, totalSize };
  }

  const spec = rangeHeader.slice('bytes='.length).split(',')[0]?.trim() || '';
  const match = spec.match(/^(\d*)-(\d*)$/);
  if (!match) {
    return { valid: false, start: 0, end: 0, chunkSize: 0, totalSize };
  }

  const [, startStr, endStr] = match;
  let start = 0;
  let end = totalSize - 1;

  if (startStr === '' && endStr === '') {
    return { valid: false, start: 0, end: 0, chunkSize: 0, totalSize };
  }

  if (startStr === '') {
    // Suffix byte range: bytes=-500
    const suffixLength = Number(endStr);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
      return { valid: false, start: 0, end: 0, chunkSize: 0, totalSize };
    }
    start = Math.max(0, totalSize - suffixLength);
    end = totalSize - 1;
  } else {
    start = Number(startStr);
    if (!Number.isFinite(start) || start < 0 || start >= totalSize) {
      return { valid: false, start: 0, end: 0, chunkSize: 0, totalSize };
    }
    if (endStr !== '') {
      end = Math.min(totalSize - 1, Number(endStr));
      if (!Number.isFinite(end) || end < start) {
        return { valid: false, start: 0, end: 0, chunkSize: 0, totalSize };
      }
    }
  }

  const chunkSize = end - start + 1;
  return { valid: true, start, end, chunkSize, totalSize };
}

export function convertSrtToVtt(srtContent: string): string {
  const normalized = srtContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const converted = normalized.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2 --> $3.$4'
  );
  return `WEBVTT\n\n${converted}\n`;
}

export async function streamFileWithRange(
  request: FastifyRequest,
  reply: FastifyReply,
  filePath: string,
  mimeType: string
): Promise<FastifyReply> {
  if (!fs.existsSync(filePath)) {
    return reply.code(404).send({ error: 'Archivo multimedia no encontrado en disco' });
  }

  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const rangeHeader = request.headers.range;

  if (rangeHeader) {
    const parsed = parseHttpRange(rangeHeader, totalSize);
    if (!parsed.valid) {
      return reply
        .code(416)
        .header('Content-Range', `bytes */${totalSize}`)
        .header('Accept-Ranges', 'bytes')
        .send({ error: 'Rango solicitado inválido' });
    }

    reply.code(206);
    reply.header('Content-Range', `bytes ${parsed.start}-${parsed.end}/${totalSize}`);
    reply.header('Accept-Ranges', 'bytes');
    reply.header('Content-Length', String(parsed.chunkSize));
    reply.header('Content-Type', mimeType);
    reply.header('Cache-Control', 'private, max-age=3600');

    const stream = fs.createReadStream(filePath, {
      start: parsed.start,
      end: parsed.end,
      highWaterMark: 256 * 1024,
    });
    return reply.send(stream);
  }

  reply.code(200);
  reply.header('Accept-Ranges', 'bytes');
  reply.header('Content-Length', String(totalSize));
  reply.header('Content-Type', mimeType);
  reply.header('Cache-Control', 'private, max-age=3600');

  const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
  return reply.send(stream);
}
