import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..', '..');

export function resolveFfmpeg() {
  return path.join(ROOT, 'tools', 'ffmpeg', 'ffmpeg.exe');
}

export function resolveFfprobe() {
  return path.join(ROOT, 'tools', 'ffmpeg', 'ffprobe.exe');
}

export function escapeFilterPath(p) {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

export function pcmToWav(pcmBuf, sampleRate = 24000, channels = 1, bitDepth = 16) {
  const byteRate = (sampleRate * channels * bitDepth) / 8;
  const blockAlign = (channels * bitDepth) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitDepth, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuf.length, 40);
  return Buffer.concat([header, pcmBuf]);
}

export function sha256String(str) {
  return crypto.createHash('sha256').update(str).digest('hex');
}

export async function sha256FileAndOpts(filePath, opts = {}) {
  const stat = await fs.stat(filePath);
  const payload = JSON.stringify({
    filePath: path.resolve(filePath).toLowerCase(),
    size: stat.size,
    mtimeMs: Math.floor(stat.mtimeMs),
    opts,
  });
  return sha256String(payload);
}

export async function getMediaInfo(filePath) {
  const ffprobe = resolveFfprobe();
  const stat = await fs.stat(filePath);
  const { stdout } = await execFileAsync(ffprobe, [
    '-v', 'error',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);
  const info = JSON.parse(stdout);
  const streams = Array.isArray(info.streams) ? info.streams : [];
  const vStream = streams.find((s) => s.codec_type === 'video') || null;
  const aStream = streams.find((s) => s.codec_type === 'audio') || null;
  const durationSec = Number.parseFloat(info.format?.duration || vStream?.duration || aStream?.duration || '0');

  return {
    durationSec: Number.isFinite(durationSec) ? durationSec : 0,
    width: vStream ? Number(vStream.width || 0) : 0,
    height: vStream ? Number(vStream.height || 0) : 0,
    hasVideo: Boolean(vStream),
    hasAudio: Boolean(aStream),
    sizeBytes: stat.size,
    videoCodec: vStream?.codec_name || null,
    audioCodec: aStream?.codec_name || null,
    pixFmt: vStream?.pix_fmt || null,
  };
}
