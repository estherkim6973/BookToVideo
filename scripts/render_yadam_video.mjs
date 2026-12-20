#!/usr/bin/env node
/**
 * Low-RAM 「금이야담」-style Video Renderer (zero-dependency ESM)
 *
 * Uses a 4-pass sequential architecture tuned for 8GB RAM (~1.6GB free):
 *   Pass 1: Probe audio duration & compute per-scene durations.
 *   Pass 2: Render each image ONE AT A TIME into _tmp_<book>/cut_XXX.mp4
 *           (1280x720, 24fps, gentle slow zoom, 0.5s fade-in/out, -threads 2).
 *   Pass 3: Stream-copy concat cuts into merged_video.mp4 (-c copy).
 *   Pass 4: Burn in Korean subtitles + mix subtle lavfi ambient bed + encode final MP4.
 *
 * Exports:
 *   - renderYadamVideo({ book, imagesDir, audioPath, srtPath, outPath, ambientMode, sceneDurations })
 *
 * CLI usage:
 *   node scripts/render_yadam_video.mjs \
 *     --book sonagi \
 *     --images 05_export_for_edit/sonagi_pilot \
 *     --audio 06_voice_and_bgm/sonagi_full_gemini_tts.wav \
 *     --srt 07_subtitles/subtitles_sonagi_pilot.srt \
 *     --out 08_final_video/sonagi_yadam.mp4 \
 *     --ambient rain
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const FFMPEG_PATH = path.join(ROOT, 'tools', 'ffmpeg', 'ffmpeg.exe');
const FFPROBE_PATH = path.join(ROOT, 'tools', 'ffmpeg', 'ffprobe.exe');

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 24;
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const VALID_AMBIENT = new Set(['rain', 'warm', 'none']);

const SUBTITLE_STYLE =
  'FontName=Malgun Gothic,Bold=1,FontSize=24,' +
  'PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BackColour=&H66000000,' +
  'BorderStyle=1,Outline=2.5,Shadow=1.5,Alignment=2,MarginV=42';

function escapeFilterPath(filePath) {
  return path
    .resolve(filePath)
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

function escapeConcatPath(filePath) {
  return path.resolve(filePath).replace(/\\/g, '/').replace(/'/g, "'\\''");
}

function naturalCompare(a, b) {
  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
}

async function runExec(bin, args) {
  return execFileAsync(bin, args, { maxBuffer: 25 * 1024 * 1024 });
}

async function probeDuration(mediaPath) {
  const { stdout } = await runExec(FFPROBE_PATH, [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    path.resolve(mediaPath),
  ]);
  const dur = parseFloat(stdout.trim());
  if (!Number.isFinite(dur) || dur <= 0) {
    throw new Error(`유효하지 않은 미디어 길이: ${mediaPath}`);
  }
  return dur;
}

async function listSortedImages(imagesDir) {
  const resolved = path.resolve(imagesDir);
  const entries = await fs.readdir(resolved, { withFileTypes: true });
  const files = entries
    .filter((e) => e.isFile() && IMAGE_EXTS.has(path.extname(e.name).toLowerCase()))
    .map((e) => e.name)
    .sort(naturalCompare)
    .map((name) => path.join(resolved, name));

  if (files.length === 0) {
    throw new Error(`이미지 파일을 찾을 수 없습니다: ${resolved}`);
  }
  return files;
}

function computeDurations(imagesCount, totalDur, sceneDurations) {
  if (Array.isArray(sceneDurations) && sceneDurations.length === imagesCount) {
    const cleaned = sceneDurations.map((d) => Math.max(1.0, Number(d) || 0));
    const sum = cleaned.reduce((a, b) => a + b, 0);
    if (sum > 0) {
      return cleaned.map((d) => (d / sum) * totalDur);
    }
  }
  const perCut = totalDur / imagesCount;
  return Array.from({ length: imagesCount }, () => perCut);
}

function buildAmbientLavfi(ambientMode, totalDur) {
  const fadeOutStart = Math.max(0, totalDur - 2).toFixed(2);
  if (ambientMode === 'rain') {
    return (
      `anoisesrc=color=pink:amplitude=0.06:duration=${totalDur.toFixed(2)},` +
      `highpass=f=250,lowpass=f=2800,volume=0.30,` +
      `afade=t=in:st=0:d=1.5,afade=t=out:st=${fadeOutStart}:d=2`
    );
  }
  if (ambientMode === 'warm') {
    return (
      `anoisesrc=color=brown:amplitude=0.05:duration=${totalDur.toFixed(2)},` +
      `lowpass=f=900,volume=0.22,` +
      `afade=t=in:st=0:d=1.5,afade=t=out:st=${fadeOutStart}:d=2`
    );
  }
  return null;
}

export async function renderYadamVideo({
  book,
  imagesDir,
  audioPath,
  srtPath = null,
  outPath,
  ambientMode = 'warm',
  sceneDurations = null,
}) {
  if (!book) throw new Error('book 이름이 필요합니다.');
  if (!imagesDir) throw new Error('imagesDir 경로가 필요합니다.');
  if (!audioPath) throw new Error('audioPath 경로가 필요합니다.');
  if (!outPath) throw new Error('outPath 경로가 필요합니다.');
  if (!VALID_AMBIENT.has(ambientMode)) {
    throw new Error(`지원하지 않는 ambientMode: ${ambientMode} (rain | warm | none)`);
  }

  const resolvedAudio = path.resolve(audioPath);
  const resolvedOut = path.resolve(outPath);
  const resolvedSrt = srtPath ? path.resolve(srtPath) : null;
  const tmpDir = path.join(os.tmpdir(), 'booktovideo_render', book);

  await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
  await fs.rm(tmpDir, { recursive: true, force: true });
  await fs.mkdir(tmpDir, { recursive: true });

  // Pass 1: Measure audio & plan durations
  const audioDur = await probeDuration(resolvedAudio);
  const totalDur = audioDur + 1.0;
  const images = await listSortedImages(imagesDir);
  const durations = computeDurations(images.length, totalDur, sceneDurations);

  console.log(
    `[render_yadam] Pass 1 완료: 이미지 ${images.length}장, 오디오 ${audioDur.toFixed(2)}s, ` +
    `목표 영상 ${totalDur.toFixed(2)}s, ambient=${ambientMode}`
  );

  // Pass 2: Render each image sequentially (1 cut at a time for low RAM)
  const cutPaths = [];
  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    const dur = Math.max(1.2, durations[i]);
    const frames = Math.max(FPS, Math.round(dur * FPS));
    const fadeOutStart = Math.max(0, dur - 0.5).toFixed(3);
    const zoomIn = i % 2 === 0;
    const zExpr = zoomIn
      ? `min(1.04,1.00+0.04*(on/${Math.max(1, frames - 1)}))`
      : `max(1.00,1.04-0.04*(on/${Math.max(1, frames - 1)}))`;

    const vf = [
      'scale=2560:1440:force_original_aspect_ratio=increase',
      'crop=2560:1440',
      `zoompan=z='${zExpr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${WIDTH}x${HEIGHT}:fps=${FPS}`,
      'fade=t=in:st=0:d=0.5',
      `fade=t=out:st=${fadeOutStart}:d=0.5`,
      'format=yuv420p',
    ].join(',');

    const cutPath = path.join(tmpDir, `cut_${String(i + 1).padStart(3, '0')}.mp4`);
    console.log(`[render_yadam] Pass 2 (${i + 1}/${images.length}): ${path.basename(img)} (${dur.toFixed(2)}s, ${zoomIn ? '1.00→1.04' : '1.04→1.00'})`);

    await runExec(FFMPEG_PATH, [
      '-y',
      '-loop', '1',
      '-i', img,
      '-vf', vf,
      '-t', dur.toFixed(3),
      '-r', String(FPS),
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '22',
      '-pix_fmt', 'yuv420p',
      '-threads', '2',
      '-an',
      cutPath,
    ]);

    cutPaths.push(cutPath);
  }

  // Pass 3: Concat cuts via stream copy
  const concatTxtPath = path.join(tmpDir, 'concat.txt');
  const concatBody = cutPaths.map((p) => `file '${escapeConcatPath(p)}'`).join('\n') + '\n';
  await fs.writeFile(concatTxtPath, concatBody, 'utf8');

  const mergedVideoPath = path.join(tmpDir, 'merged_video.mp4');
  console.log(`[render_yadam] Pass 3: concat (${cutPaths.length} cuts → merged_video.mp4)`);
  await runExec(FFMPEG_PATH, [
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', concatTxtPath,
    '-c', 'copy',
    mergedVideoPath,
  ]);

  // Pass 4: Final mux to local temp file first (avoids Google Drive locking/corruption)
  const localFinalPath = path.join(tmpDir, 'final.mp4');

  const buildMuxArgs = (useFaststart) => {
    const muxArgs = ['-y', '-i', mergedVideoPath, '-i', resolvedAudio];
    const ambientLavfi = buildAmbientLavfi(ambientMode, totalDur);
    if (ambientLavfi) {
      muxArgs.push('-f', 'lavfi', '-i', ambientLavfi);
    }

    const subtitleFilter = resolvedSrt
      ? `subtitles='${escapeFilterPath(resolvedSrt)}':fontsdir='${escapeFilterPath('C:\\Windows\\Fonts')}':force_style='${SUBTITLE_STYLE}'`
      : null;

    if (ambientLavfi) {
      const filterParts = [];
      if (subtitleFilter) {
        filterParts.push(`[0:v:0]${subtitleFilter}[vout]`);
      }
      filterParts.push(
        '[1:a]volume=1.0[narr]',
        '[2:a]anull[amb]',
        '[narr][amb]amix=inputs=2:duration=first:dropout_transition=2,volume=1.2,alimiter=limit=0.95[aout]'
      );
      muxArgs.push('-filter_complex', filterParts.join(';'));
      muxArgs.push('-map', subtitleFilter ? '[vout]' : '0:v:0', '-map', '[aout]');
    } else {
      if (subtitleFilter) {
        muxArgs.push('-vf', subtitleFilter);
      }
      muxArgs.push('-map', '0:v:0', '-map', '1:a:0');
    }

    muxArgs.push(
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '22',
      '-pix_fmt', 'yuv420p',
      '-threads', '2',
      '-c:a', 'aac',
      '-b:a', '160k',
      '-shortest'
    );
    if (useFaststart) {
      muxArgs.push('-movflags', '+faststart');
    }
    muxArgs.push(localFinalPath);
    return muxArgs;
  };

  async function verifyVideoStreams(filePath) {
    const { stdout } = await runExec(FFPROBE_PATH, [
      '-v', 'error',
      '-show_entries', 'stream=codec_name,pix_fmt',
      '-of', 'default=noprint_wrappers=1',
      filePath,
    ]);
    const hasH264 = /\bcodec_name=h264\b/.test(stdout);
    const hasAac = /\bcodec_name=aac\b/.test(stdout);
    const hasUnknownPix = /\bpix_fmt=unknown\b/.test(stdout);
    if (!hasH264 || !hasAac || hasUnknownPix) {
      return { ok: false, reason: `Invalid streams (${stdout.trim().replace(/\r?\n/g, ', ')})` };
    }
    return { ok: true, reason: '' };
  }

  async function runDecodeIntegrityGate(filePath) {
    const streamCheck = await verifyVideoStreams(filePath);
    if (!streamCheck.ok) return streamCheck;
    const { stderr } = await runExec(FFMPEG_PATH, [
      '-v', 'error',
      '-i', filePath,
      '-f', 'null',
      '-',
    ]);
    const errText = (stderr || '').trim();
    if (errText) {
      return { ok: false, reason: `Decode errors: ${errText.slice(0, 400)}` };
    }
    return { ok: true, reason: '' };
  }

  console.log(`[render_yadam] Pass 4: 로컬 임시 파일 렌더링 → ${localFinalPath}`);
  await runExec(FFMPEG_PATH, buildMuxArgs(true));

  let gate = await runDecodeIntegrityGate(localFinalPath);
  if (!gate.ok) {
    console.warn(`[render_yadam] Pass 4 무결성 검증 실패(${gate.reason}) → +faststart 없이 재시도합니다.`);
    await runExec(FFMPEG_PATH, buildMuxArgs(false));
    gate = await runDecodeIntegrityGate(localFinalPath);
    if (!gate.ok) {
      throw new Error(`Pass 4 디코드 무결성 검증 최종 실패: ${gate.reason}`);
    }
  }

  // Copy verified clean MP4 into destination folder
  await fs.rm(resolvedOut, { force: true });
  await fs.copyFile(localFinalPath, resolvedOut);

  const outStat = await fs.stat(resolvedOut);
  if (outStat.size <= 100 * 1024) {
    throw new Error(`출력 파일이 비정상적으로 작습니다 (${outStat.size} bytes): ${resolvedOut}`);
  }
  const finalStreamCheck = await verifyVideoStreams(resolvedOut);
  if (!finalStreamCheck.ok) {
    throw new Error(`복사된 출력 파일 검증 실패: ${finalStreamCheck.reason}`);
  }

  const finalDur = await probeDuration(resolvedOut);

  // Clean up local temp folder after verifying destination output
  await fs.rm(tmpDir, { recursive: true, force: true });

  return {
    outPath: resolvedOut,
    sizeBytes: outStat.size,
    durationSec: finalDur,
    width: WIDTH,
    height: HEIGHT,
    fps: FPS,
    imagesCount: images.length,
    ambientMode,
  };
}

function parseCliArgs(argv) {
  const opts = { ambient: 'warm', sceneDurations: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--book') opts.book = argv[++i];
    else if (arg === '--images') opts.images = argv[++i];
    else if (arg === '--audio') opts.audio = argv[++i];
    else if (arg === '--srt') opts.srt = argv[++i];
    else if (arg === '--out') opts.out = argv[++i];
    else if (arg === '--ambient') opts.ambient = argv[++i];
    else if (arg === '--scene-durations') {
      const raw = argv[++i] ?? '';
      const parsed = raw
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n > 0);
      if (parsed.length === 0) {
        throw new Error(`유효하지 않은 --scene-durations 값: "${raw}"`);
      }
      opts.sceneDurations = parsed;
    }
    else if (arg === '-h' || arg === '--help') opts.help = true;
    else throw new Error(`알 수 없는 옵션: ${arg}`);
  }
  return opts;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help || !opts.book || !opts.images || !opts.audio || !opts.out) {
    console.log(`
사용법:
  node scripts/render_yadam_video.mjs \\
    --book <name> \\
    --images <imagesDir> \\
    --audio <audio.wav> \\
    [--srt <subtitles.srt>] \\
    --out <output.mp4> \\
    [--ambient rain|warm|none] \\
    [--scene-durations "6.6,3.8,3.3,..."]
`);
    process.exitCode = opts.help ? 0 : 1;
    return;
  }

  const info = await renderYadamVideo({
    book: opts.book,
    imagesDir: opts.images,
    audioPath: opts.audio,
    srtPath: opts.srt || null,
    outPath: opts.out,
    ambientMode: opts.ambient || 'warm',
    sceneDurations: opts.sceneDurations || null,
  });

  console.log(
    `[render_yadam] 완료: ${info.outPath} ` +
    `(${(info.sizeBytes / 1024 / 1024).toFixed(2)} MB, ${info.durationSec.toFixed(1)}s, ${info.width}x${info.height})`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[render_yadam] 오류:', err.message);
    process.exitCode = 1;
  });
}
