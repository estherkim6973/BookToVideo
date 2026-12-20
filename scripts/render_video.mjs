import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  ROOT,
  resolveFfmpeg,
  resolveFfprobe,
  getMediaInfo,
  escapeFilterPath,
  sha256FileAndOpts,
} from './lib/media.mjs';

const execFileAsync = promisify(execFile);
const CACHE_DIR = path.join(ROOT, 'tools', '.cache', 'scenes');
const MOTION_MODES = ['zoomIn', 'panRight', 'zoomOut', 'panLeft'];

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

let cachedFilters = null;
async function getAvailableFilters(ffmpeg) {
  if (cachedFilters) return cachedFilters;
  const { stdout } = await execFileAsync(ffmpeg, ['-hide_banner', '-filters'], {
    maxBuffer: 4 * 1024 * 1024,
  });
  const set = new Set();
  for (const line of stdout.split(/\r?\n/)) {
    const m = line.match(/^\s*[A-Z.]{2,}\s+([a-zA-Z0-9_]+)\s+/);
    if (m) set.add(m[1]);
  }
  cachedFilters = set;
  return set;
}

async function resolveKoreanFont() {
  const candidates = [
    'C:/Windows/Fonts/malgunbd.ttf',
    'C:/Windows/Fonts/malgun.ttf',
  ];
  for (const c of candidates) {
    if (await exists(c)) return c;
  }
  return null;
}

function buildMotionFilter(mode, frames, width, height, moodPreset) {
  let zoomExpr;
  let xExpr;
  let yExpr;

  if (mode === 'zoomIn') {
    zoomExpr = `min(1.0+0.07*on/${frames},1.07)`;
    xExpr = `iw/2-(iw/zoom/2)`;
    yExpr = `ih/2-(ih/zoom/2)`;
  } else if (mode === 'zoomOut') {
    zoomExpr = `max(1.07-0.07*on/${frames},1.0)`;
    xExpr = `iw/2-(iw/zoom/2)`;
    yExpr = `ih/2-(ih/zoom/2)`;
  } else if (mode === 'panRight') {
    zoomExpr = `1.06`;
    xExpr = `(iw-iw/zoom)*on/${frames}`;
    yExpr = `ih/2-(ih/zoom/2)`;
  } else {
    zoomExpr = `1.06`;
    xExpr = `(iw-iw/zoom)*(1-on/${frames})`;
    yExpr = `ih/2-(ih/zoom/2)`;
  }

  let grade = '';
  if (moodPreset === 'sonagi') {
    grade = `,eq=contrast=1.03:saturation=0.96:brightness=0.01,vignette=angle=PI/7`;
  } else if (moodPreset === 'heungbu') {
    grade = `,eq=contrast=1.06:saturation=1.10:brightness=0.01,vignette=angle=PI/8`;
  }

  return (
    `scale=1600:900:force_original_aspect_ratio=increase,` +
    `crop=1600:900,` +
    `zoompan=z='${zoomExpr}':d=${frames}:s=${width}x${height}:fps=24:x='${xExpr}':y='${yExpr}',` +
    `setsar=1${grade}`
  );
}

async function renderSceneChunk({ ffmpeg, imgPath, durSec, motionMode, moodPreset, width, height, fps }) {
  await fs.mkdir(CACHE_DIR, { recursive: true });
  const durMs = Math.round(durSec * 1000);
  const hash = await sha256FileAndOpts(imgPath, { durMs, motionMode, moodPreset, width, height, fps, v: 2 });
  const cachePath = path.join(CACHE_DIR, `${hash.slice(0, 20)}.mp4`);

  if (await exists(cachePath)) {
    const st = await fs.stat(cachePath);
    if (st.size > 10_000) {
      return { clipPath: cachePath, hit: true };
    }
  }

  const frames = Math.max(12, Math.round(durSec * fps));
  const vf = buildMotionFilter(motionMode, frames, width, height, moodPreset);
  const tmpOut = `${cachePath}.tmp.mp4`;

  const args = [
    '-y',
    '-loop', '1',
    '-t', durSec.toFixed(3),
    '-i', imgPath,
    '-vf', vf,
    '-r', String(fps),
    '-t', durSec.toFixed(3),
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-crf', '19',
    '-pix_fmt', 'yuv420p',
    '-an',
    '-threads', '2',
    tmpOut,
  ];

  await execFileAsync(ffmpeg, args, { maxBuffer: 12 * 1024 * 1024 });
  await fs.rename(tmpOut, cachePath);
  return { clipPath: cachePath, hit: false };
}

async function buildTitleTempFile(titleText) {
  const tmpPath = path.join(os.tmpdir(), `btv_title_${Date.now()}.txt`);
  await fs.writeFile(tmpPath, titleText, 'utf8');
  return tmpPath;
}

async function renderBookVideo({
  book,
  imagesDir,
  audioPath,
  srtPath = null,
  bgmPath = null,
  titleText = '',
  moodPreset = 'sonagi',
  outPath,
  fadeDuration = 0.6,
}) {
  const totalStart = Date.now();
  const ffmpeg = resolveFfmpeg();
  const ffprobe = resolveFfprobe();

  await fs.access(ffmpeg);
  await fs.access(ffprobe);
  await fs.access(audioPath);

  const filters = await getAvailableFilters(ffmpeg);
  const canXfade = filters.has('xfade');
  const canSubtitles = filters.has('subtitles');
  const canDrawtext = filters.has('drawtext');
  const canDrawbox = filters.has('drawbox');
  const canLoudnorm = filters.has('loudnorm');
  const canAmix = filters.has('amix');

  const entries = await fs.readdir(imagesDir);
  const images = entries
    .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    .map((f) => path.join(imagesDir, f));

  if (images.length === 0) {
    throw new Error(`이미지 폴더에 파일이 없습니다: ${imagesDir}`);
  }

  const audioInfo = await getMediaInfo(audioPath);
  const audioDur = audioInfo.durationSec;
  const totalDur = audioDur + 1.5;
  const baseDur = totalDur / images.length;
  const width = 1280;
  const height = 720;
  const fps = 24;
  const useXfade = canXfade && images.length >= 2 && images.length <= 16 && baseDur > fadeDuration * 2;
  const effectiveFade = useXfade ? fadeDuration : 0;

  console.log(`[Render] 작품: ${book} (${moodPreset})`);
  console.log(`[Render] 이미지 ${images.length}장 × ${baseDur.toFixed(2)}초 = 총 ${totalDur.toFixed(2)}초 (오디오 ${audioDur.toFixed(2)}초, xfade=${useXfade})`);

  // Stage 1: Chunked, cached per-scene rendering (concurrency=1 for 8GB RAM stability)
  const sceneStart = Date.now();
  const clipPaths = [];
  let cacheHits = 0;
  let cacheMisses = 0;

  for (let i = 0; i < images.length; i++) {
    const clipDur = useXfade && i < images.length - 1 ? baseDur + effectiveFade : baseDur;
    const motionMode = MOTION_MODES[i % MOTION_MODES.length];
    const { clipPath, hit } = await renderSceneChunk({
      ffmpeg,
      imgPath: images[i],
      durSec: clipDur,
      motionMode,
      moodPreset,
      width,
      height,
      fps,
    });
    clipPaths.push(clipPath);
    if (hit) cacheHits++;
    else cacheMisses++;
    console.log(`  [Scene ${i + 1}/${images.length}] ${hit ? 'CACHE HIT' : 'RENDERED'} (${motionMode}, ${clipDur.toFixed(2)}s) ${path.basename(images[i])}`);
  }
  const sceneRenderMs = Date.now() - sceneStart;

  // Stage 2: Final assembly pass (xfade or concat fallback, scrim, title, SRT, loudnorm + ducked BGM)
  const assembleStart = Date.now();
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  const fontPath = await resolveKoreanFont();
  const useTitle = Boolean(titleText && canDrawtext && fontPath);
  const useSrt = Boolean(srtPath && canSubtitles && (await exists(srtPath)));
  const useBgm = Boolean(bgmPath && canAmix && (await exists(bgmPath)));

  let titleFilePath = null;
  let concatListPath = null;
  const tmpOutPath = path.join(os.tmpdir(), `btv_out_${book}_${Date.now()}.mp4`);

  const runAssembly = async (modeXfade) => {
    const args = ['-y'];
    const vParts = [];

    if (modeXfade) {
      for (const cp of clipPaths) args.push('-i', cp);
      let prev = '0:v';
      for (let i = 1; i < clipPaths.length; i++) {
        const offset = (baseDur * i).toFixed(3);
        const outLabel = i === clipPaths.length - 1 ? 'vjoined' : `vx${i}`;
        vParts.push(`[${prev}][${i}:v]xfade=transition=fade:duration=${effectiveFade.toFixed(2)}:offset=${offset}[${outLabel}]`);
        prev = outLabel;
      }
      if (clipPaths.length === 1) vParts.push(`[0:v]null[vjoined]`);
    } else {
      concatListPath = path.join(os.tmpdir(), `btv_concat_${Date.now()}.txt`);
      const lines = clipPaths.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
      await fs.writeFile(concatListPath, lines.join('\n'), 'utf8');
      args.push('-f', 'concat', '-safe', '0', '-i', concatListPath);
      vParts.push(`[0:v]null[vjoined]`);
    }

    const audioInputIdx = modeXfade ? clipPaths.length : 1;
    args.push('-i', audioPath);

    let bgmInputIdx = -1;
    if (useBgm) {
      bgmInputIdx = audioInputIdx + 1;
      args.push('-stream_loop', '-1', '-i', bgmPath);
    }

    let vLabel = 'vjoined';
    // Translucent dark bottom subtitle scrim for 「금이야담」-style readability
    if (canDrawbox && useSrt) {
      vParts.push(`[${vLabel}]drawbox=x=0:y=ih-108:w=iw:h=108:color=black@0.42:t=fill[vscrim]`);
      vLabel = 'vscrim';
    }

    // Subtle 3.5s intro title card
    if (useTitle) {
      titleFilePath = await buildTitleTempFile(titleText);
      const escFont = escapeFilterPath(fontPath);
      const escTxt = escapeFilterPath(titleFilePath);
      vParts.push(
        `[${vLabel}]drawtext=fontfile='${escFont}':textfile='${escTxt}':fontcolor=white:fontsize=52:` +
        `borderw=3:bordercolor=black@0.8:shadowx=2:shadowy=2:shadowcolor=black@0.6:` +
        `x=(w-text_w)/2:y=(h-text_h)/2-20:enable='between(t,0,3.5)':` +
        `alpha='if(lt(t,0.6),t/0.6,if(gt(t,2.8),(3.5-t)/0.7,1))'[vtitle]`
      );
      vLabel = 'vtitle';
    }

    // Crisp Korean subtitle burn-in
    if (useSrt) {
      const escSrt = escapeFilterPath(srtPath);
      vParts.push(
        `[${vLabel}]subtitles='${escSrt}':force_style='FontName=Malgun Gothic,FontSize=24,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2.5,Shadow=1,MarginV=30'[vsub]`
      );
      vLabel = 'vsub';
    }

    // Force standard TV-range yuv420p for maximum YouTube / player compatibility
    vParts.push(`[${vLabel}]format=yuv420p[vfinal]`);
    vLabel = 'vfinal';

    // Audio mastering chain
    const aParts = [];
    const normFilter = canLoudnorm ? 'loudnorm=I=-16:TP=-1.5:LRA=11' : 'anull';
    if (useBgm) {
      aParts.push(`[${audioInputIdx}:a]${normFilter},apad=pad_dur=1.5[voice]`);
      aParts.push(
        `[${bgmInputIdx}:a]volume=0.11,atrim=0:${totalDur.toFixed(2)},` +
        `afade=t=in:st=0:d=1.2,afade=t=out:st=${Math.max(0, totalDur - 2.5).toFixed(2)}:d=2.5[bgm]`
      );
      aParts.push(`[voice][bgm]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[aout]`);
    } else {
      aParts.push(`[${audioInputIdx}:a]${normFilter},apad=pad_dur=1.5[aout]`);
    }

    const filterComplex = [...vParts, ...aParts].join(';');
    args.push(
      '-filter_complex', filterComplex,
      '-map', `[${vLabel}]`,
      '-map', '[aout]',
      '-t', totalDur.toFixed(2),
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '23',
      '-g', '48',
      '-keyint_min', '24',
      '-pix_fmt', 'yuv420p',
      '-color_range', 'tv',
      '-threads', '2',
      '-c:a', 'aac',
      '-ar', '48000',
      '-b:a', '160k',
      '-movflags', '+faststart',
      tmpOutPath
    );

    await execFileAsync(ffmpeg, args, { maxBuffer: 20 * 1024 * 1024 });
  };

  try {
    try {
      await runAssembly(useXfade);
    } catch (err) {
      if (useXfade) {
        console.warn(`[Render] xfade 조립 실패, concat 폴백으로 재시도: ${err.message.slice(0, 160)}`);
        await runAssembly(false);
      } else {
        throw err;
      }
    }

    // Verify clean decode in non-synced temp dir before replacing final output
    const { stderr: decodeErrs } = await execFileAsync(ffmpeg, ['-v', 'error', '-i', tmpOutPath, '-f', 'null', '-'], {
      maxBuffer: 10 * 1024 * 1024,
    });
    if (decodeErrs && decodeErrs.trim()) {
      throw new Error(`출력 MP4 디코드 검증 실패:\n${decodeErrs.trim().slice(0, 400)}`);
    }

    // Copy atomically into destination (safe across C:\Temp -> Google Drive synced folder)
    await fs.copyFile(tmpOutPath, outPath);
  } finally {
    if (titleFilePath) await fs.unlink(titleFilePath).catch(() => {});
    if (concatListPath) await fs.unlink(concatListPath).catch(() => {});
    await fs.unlink(tmpOutPath).catch(() => {});
  }

  const assembleMs = Date.now() - assembleStart;
  const totalMs = Date.now() - totalStart;
  const outInfo = await getMediaInfo(outPath);

  console.log(
    `[Render] 완료! ${(outInfo.sizeBytes / 1024 / 1024).toFixed(2)} MB, ${outInfo.durationSec.toFixed(1)}s, ` +
    `${outInfo.width}x${outInfo.height} | cache=${cacheHits}/${images.length} | ` +
    `scenes=${(sceneRenderMs / 1000).toFixed(1)}s, assemble=${(assembleMs / 1000).toFixed(1)}s, total=${(totalMs / 1000).toFixed(1)}s`
  );

  return {
    outPath,
    sizeBytes: outInfo.sizeBytes,
    durationSec: outInfo.durationSec,
    width: outInfo.width,
    height: outInfo.height,
    imagesUsed: images.length,
    cacheHits,
    cacheMisses,
    sceneRenderMs,
    assembleMs,
    totalMs,
  };
}

async function main() {
  const target = process.argv[2] || 'sonagi_yadam';
  const heungbuFullAudio = path.join(ROOT, '06_voice_and_bgm', 'heungbu_full_gemini_tts.wav');
  const heungbuAudio = (await exists(heungbuFullAudio))
    ? heungbuFullAudio
    : path.join(ROOT, '06_voice_and_bgm', 'heungbu_gemini_tts.wav');

  const presets = {
    sonagi_yadam: {
      book: 'sonagi_yadam',
      imagesDir: path.join(ROOT, '04_assets', 'images', 'yadam_sonagi'),
      audioPath: path.join(ROOT, '06_voice_and_bgm', 'sonagi_full_gemini_tts.wav'),
      bgmPath: path.join(ROOT, '04_assets', 'audio', 'sonagi_ambient_rain_pad.wav'),
      srtPath: path.join(ROOT, '07_subtitles', 'subtitles_sonagi_yadam.srt'),
      titleText: '황순원 · 소나기',
      moodPreset: 'sonagi',
      outPath: path.join(ROOT, '08_final_video', 'sonagi_yadam_final.mp4'),
    },
    heungbu_yadam: {
      book: 'heungbu_yadam',
      imagesDir: path.join(ROOT, '04_assets', 'images', 'yadam_heungbu'),
      audioPath: heungbuAudio,
      bgmPath: path.join(ROOT, '04_assets', 'audio', 'heungbu_ambient_folk_pad.wav'),
      srtPath: path.join(ROOT, '07_subtitles', 'subtitles_heungbu_yadam.srt'),
      titleText: '전래동화 · 흥부전',
      moodPreset: 'heungbu',
      outPath: path.join(ROOT, '08_final_video', 'heungbu_yadam_final.mp4'),
    },
    sonagi_drama: {
      book: 'sonagi_drama',
      imagesDir: path.join(ROOT, '04_assets', 'images', 'yadam_sonagi'),
      audioPath: path.join(ROOT, '06_voice_and_bgm', 'sonagi_drama_full.wav'),
      bgmPath: path.join(ROOT, '04_assets', 'audio', 'sonagi_ambient_rain_pad.wav'),
      srtPath: path.join(ROOT, '07_subtitles', 'subtitles_sonagi_drama.srt'),
      titleText: '소나기 드라마',
      moodPreset: 'sonagi',
      outPath: path.join(ROOT, '08_final_video', 'sonagi_drama_full.mp4'),
    },
    sonagi: {
      book: 'sonagi',
      imagesDir: path.join(ROOT, '05_export_for_edit', 'sonagi_pilot'),
      audioPath: path.join(ROOT, '06_voice_and_bgm', 'sonagi_full_gemini_tts.wav'),
      srtPath: path.join(ROOT, '07_subtitles', 'subtitles_sonagi_pilot.srt'),
      titleText: '소나기',
      moodPreset: 'sonagi',
      outPath: path.join(ROOT, '08_final_video', 'sonagi_pilot.mp4'),
    },
    heungbu: {
      book: 'heungbu',
      imagesDir: path.join(ROOT, '05_export_for_edit', 'heungbu_pilot'),
      audioPath: path.join(ROOT, '06_voice_and_bgm', 'heungbu_gemini_tts.wav'),
      srtPath: path.join(ROOT, '07_subtitles', 'subtitles_heungbu_pilot.srt'),
      titleText: '흥부전',
      moodPreset: 'heungbu',
      outPath: path.join(ROOT, '08_final_video', 'heungbu_pilot.mp4'),
    },
  };

  const cfg = presets[target];
  if (!cfg) {
    console.log(`사용법: node scripts/render_video.mjs [${Object.keys(presets).join('|')}]`);
    process.exit(1);
  }
  await renderBookVideo(cfg);
}

export { renderBookVideo };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[Render] 오류:', err.message);
    process.exit(1);
  });
}
