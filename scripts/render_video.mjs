import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { probeAudioDuration, validateSrt, syncSrtToAudio } from './sync_subtitles.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const SCENE_HEADING_RE = /^##\s+(?:Scene|Prologue|Ending|Epilogue|Intro|Outro|Act)\b/i;
const SKIP_TAGS = /^(BGM|SFX|화면|카메라|이미지|분위기|효과음|여백|CUT|컷)/i;

async function fileExists(p) {
  if (!p) return false;
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function resolveBinary(name) {
  const localCandidates =
    process.platform === 'win32'
      ? [
          path.join(ROOT, 'tools', 'ffmpeg', `${name}.exe`),
          path.join(ROOT, 'tools', 'ffmpeg', name),
        ]
      : [path.join(ROOT, 'tools', 'ffmpeg', name)];

  for (const candidate of localCandidates) {
    if (await fileExists(candidate)) {
      return candidate;
    }
  }

  try {
    await execFileAsync(name, ['-version']);
    return name;
  } catch {
    // Also check via where/which for clearer diagnostics
    const locator = process.platform === 'win32' ? 'where' : 'which';
    try {
      const { stdout } = await execFileAsync(locator, [name]);
      const found = stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      if (found) return found;
    } catch {
      // Binary genuinely missing
    }
  }

  throw new Error(
    `FFmpeg 바이너리(${name})를 찾을 수 없습니다. tools/ffmpeg/ 또는 시스템 PATH에 설치해 주세요.`
  );
}

function escapeFilterPath(p, platform = process.platform) {
  if (platform === 'win32') {
    // Windows FFmpeg filtergraph escaping: convert separators to '/', escape ':' and "'"
    return p
      .replace(/\\/g, '/')
      .replace(/:/g, '\\:')
      .replace(/'/g, "'\\\\\\''");
  }
  // POSIX (Linux/macOS): preserve forward slashes, escape backslashes, colons, and single quotes
  return p
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "'\\\\\\''");
}

function cleanSpokenForWeight(raw) {
  let s = String(raw ?? '')
    .replace(/\*\([^)]*\)\*\s*/g, '')
    .replace(/\([^)]*정적[^)]*\)/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (
    (s.startsWith('"') && s.endsWith('"') && s.indexOf('"', 1) === s.length - 1) ||
    (s.startsWith('\u201C') && s.endsWith('\u201D') && s.indexOf('\u201D', 1) === s.length - 1) ||
    (s.startsWith("'") && s.endsWith("'") && s.indexOf("'", 1) === s.length - 1)
  ) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

/**
 * Parse ## Scene / ## Prologue / ## Ending sections from a markdown script
 * and compute spoken character count weights per scene.
 */
async function parseSceneWeights(scriptPath) {
  if (!(await fileExists(scriptPath))) return [];
  const raw = await fs.readFile(scriptPath, 'utf8');
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/);

  const scenes = [];
  let current = null;
  let inBlock = false;

  for (const rawLine of lines) {
    const t = rawLine.trim();
    if (!t) continue;

    if (t.startsWith('##')) {
      inBlock = false;
      if (SCENE_HEADING_RE.test(t)) {
        current = { heading: t.replace(/^##\s+/, '').trim(), charCount: 0, lines: [] };
        scenes.push(current);
      } else {
        current = null;
      }
      continue;
    }

    if (!current) continue;

    if (
      t.startsWith('#') ||
      t.startsWith('---') ||
      t.startsWith('>') ||
      t.startsWith('|') ||
      t.startsWith('```') ||
      t.startsWith('*(')
    ) {
      inBlock = false;
      continue;
    }

    const blockTag =
      t.match(/^(?:[-*]\s*)?\*\*\[([^\]]+)\]\*\*\s*$/) ||
      t.match(/^(?:[-*]\s*)?\[([^\]]+)\]\s*$/);
    if (blockTag) {
      inBlock = !SKIP_TAGS.test(blockTag[1].trim());
      continue;
    }

    const inlineTag =
      t.match(/^(?:[-*]\s*)?\*\*\[([^\]]+)\]\*\*\s*(.+)$/) ||
      t.match(/^(?:[-*]\s*)?\[([^\]]+)\]\s*(.+)$/);
    if (inlineTag) {
      inBlock = false;
      if (SKIP_TAGS.test(inlineTag[1].trim())) continue;
      const cleaned = cleanSpokenForWeight(inlineTag[2]);
      if (cleaned) {
        current.lines.push(cleaned);
        current.charCount += cleaned.replace(/\s+/g, '').length;
      }
      continue;
    }

    if (/^[-*]\s*\*\*/.test(t)) {
      inBlock = false;
      continue;
    }

    if (inBlock) {
      const cleaned = cleanSpokenForWeight(t);
      if (cleaned) {
        current.lines.push(cleaned);
        current.charCount += cleaned.replace(/\s+/g, '').length;
      }
    }
  }

  return scenes;
}

function distributeDurationByWeights(weights, totalDur) {
  const n = weights.length;
  const totalMs = Math.max(n, Math.round(totalDur * 1000));
  const safeWeights = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 1));
  const sum = safeWeights.reduce((a, b) => a + b, 0);

  const minMs = Math.min(1500, Math.floor((totalMs / n) * 0.4));
  const rawMs = safeWeights.map((w) => (w / sum) * totalMs);

  // If pure proportional allocation already respects minMs for every scene, keep exact proportions
  let msList;
  if (rawMs.every((v) => v >= minMs)) {
    const floors = rawMs.map((v) => Math.floor(v));
    let rem = totalMs - floors.reduce((a, b) => a + b, 0);
    const order = rawMs
      .map((v, idx) => ({ idx, frac: v - floors[idx] }))
      .sort((a, b) => b.frac - a.frac);
    for (let k = 0; k < rem && k < order.length; k++) {
      floors[order[k].idx] += 1;
    }
    msList = floors;
  } else {
    const distributable = Math.max(0, totalMs - n * minMs);
    const rawExtras = safeWeights.map((w) => (w / sum) * distributable);
    const floorExtras = rawExtras.map((v) => Math.floor(v));
    let rem = distributable - floorExtras.reduce((a, b) => a + b, 0);
    const order = rawExtras
      .map((v, idx) => ({ idx, frac: v - floorExtras[idx] }))
      .sort((a, b) => b.frac - a.frac);
    for (let k = 0; k < rem && k < order.length; k++) {
      floorExtras[order[k].idx] += 1;
    }
    msList = floorExtras.map((e) => minMs + e);
  }

  return msList.map((ms) => Number((ms / 1000).toFixed(3)));
}

/**
 * Determine per-image durations:
 * 1. Explicit sceneDurations array matching imageCount
 * 2. Proportional weights from scriptPath scene spoken character counts (when scene count matches imageCount)
 * 3. Equal split fallback
 */
async function computeSceneDurations({ imageCount, totalDur, sceneDurations = null, scriptPath = null }) {
  if (!Number.isInteger(imageCount) || imageCount <= 0) {
    throw new Error(`imageCount는 양의 정수여야 합니다: ${imageCount}`);
  }
  if (!Number.isFinite(totalDur) || totalDur <= 0) {
    throw new Error(`totalDur는 양수여야 합니다: ${totalDur}`);
  }

  if (
    Array.isArray(sceneDurations) &&
    sceneDurations.length === imageCount &&
    sceneDurations.every((d) => typeof d === 'number' && Number.isFinite(d) && d > 0)
  ) {
    return sceneDurations.map((d) => Number(d.toFixed(3)));
  }

  if (scriptPath) {
    const scenes = await parseSceneWeights(scriptPath);
    if (scenes.length === imageCount) {
      const weights = scenes.map((s) => s.charCount);
      const totalChars = weights.reduce((a, b) => a + b, 0);
      if (totalChars > 0) {
        return distributeDurationByWeights(weights, totalDur);
      }
    }
  }

  return distributeDurationByWeights(Array(imageCount).fill(1), totalDur);
}

async function renderBookVideo({
  book,
  imagesDir,
  audioPath,
  srtPath,
  outPath,
  syncSrt = true,
  sceneDurations = null,
  scriptPath = null,
  tracksDir = null,
}) {
  const ffmpeg = await resolveBinary('ffmpeg');
  const ffprobe = await resolveBinary('ffprobe');

  await fs.access(audioPath);

  const entries = await fs.readdir(imagesDir);
  const images = entries
    .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    .map((f) => path.join(imagesDir, f));

  if (images.length === 0) {
    throw new Error(`이미지 폴더에 파일이 없습니다: ${imagesDir}`);
  }

  const audioDur = await probeAudioDuration(audioPath, ffprobe);
  const totalDur = audioDur + 1.5; // slight outro tail
  const usedDurations = await computeSceneDurations({
    imageCount: images.length,
    totalDur,
    sceneDurations,
    scriptPath,
  });
  const fps = 24;
  const width = 1280;
  const height = 720; // crisp 720p HD for fast low-RAM rendering on i5-7200U / 8GB RAM

  const plannedTotalDur = usedDurations.reduce((a, b) => a + b, 0);
  console.log(`[Render] 작품: ${book}`);
  console.log(
    `[Render] 이미지 ${images.length}장 (씬별 길이: ${usedDurations.map((d) => `${d.toFixed(1)}s`).join(', ')}) = 총 ${plannedTotalDur.toFixed(2)}초 (오디오 ${audioDur.toFixed(2)}초)`
  );

  // Sync & QA-validate subtitles before building FFmpeg filter_complex
  let effectiveSrtPath = null;
  let srtSync = null;

  const srtExists = await fileExists(srtPath);
  const scriptExists = await fileExists(scriptPath);
  const tracksExists = await fileExists(tracksDir);

  if (syncSrt && (srtExists || scriptExists || tracksExists)) {
    const syncedOutPath = srtPath
      ? /\.synced\.srt$/i.test(srtPath)
        ? srtPath
        : srtPath.replace(/\.srt$/i, '') + '.synced.srt'
      : outPath.replace(/\.[^.]+$/, '') + '.synced.srt';

    const syncResult = await syncSrtToAudio({
      srtPath: srtExists ? srtPath : null,
      audioPath,
      outPath: syncedOutPath,
      ffprobePath: ffprobe,
      scriptPath: scriptExists ? scriptPath : null,
      tracksDir: tracksExists ? tracksDir : null,
    });

    const syncedRaw = await fs.readFile(syncResult.outPath, 'utf8');
    const qa = validateSrt(syncedRaw, audioDur);
    srtSync = { ...syncResult, validation: qa };

    if (!qa.valid) {
      throw new Error(
        `[Render] SRT QA 검증 실패 (${syncResult.outPath}): ${qa.errors.join('; ')}`
      );
    }
    if (qa.warnings.length > 0) {
      console.warn(`[Render] SRT QA 경고: ${qa.warnings.join('; ')}`);
    }
    console.log(
      `[Render] SRT 싱크 완료 (mode=${syncResult.mode}, adjusted=${syncResult.adjusted}, cues=${syncResult.cueCount}, end=${syncResult.syncedEndSec.toFixed(2)}s / audio=${audioDur.toFixed(2)}s)`
    );
    effectiveSrtPath = syncResult.outPath;
  } else if (srtExists) {
    effectiveSrtPath = srtPath;
  } else if (srtPath) {
    console.warn(`[Render] 자막 파일 없음(건너뜀): ${srtPath}`);
  }

  // Build FFmpeg inputs with per-scene durations
  const args = ['-y'];
  for (let i = 0; i < images.length; i++) {
    args.push('-loop', '1', '-t', usedDurations[i].toFixed(3), '-i', images[i]);
  }
  args.push('-i', audioPath);

  // Build filter_complex with gentle Ken Burns zoom alternating in/out per scene
  const filterParts = [];
  for (let i = 0; i < images.length; i++) {
    const imgDur = usedDurations[i];
    const frames = Math.max(1, Math.round(imgDur * fps));
    const fadeDur = Math.min(0.6, imgDur / 3);
    const zoomExpr =
      i % 2 === 0
        ? `min(zoom+0.0005,1.08)`
        : `if(lte(zoom,1.0),1.08,max(1.001,zoom-0.0005))`;
    filterParts.push(
      `[${i}:v]scale=${width * 2}:${height * 2}:force_original_aspect_ratio=increase,` +
      `crop=${width * 2}:${height * 2},` +
      `zoompan=z='${zoomExpr}':d=${frames}:s=${width}x${height}:fps=${fps}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)',` +
      `setsar=1,fade=t=in:st=0:d=${fadeDur.toFixed(2)},fade=t=out:st=${Math.max(0, imgDur - fadeDur).toFixed(2)}:d=${fadeDur.toFixed(2)}[v${i}]`
    );
  }

  const concatInputs = images.map((_, i) => `[v${i}]`).join('');
  filterParts.push(`${concatInputs}concat=n=${images.length}:v=1:a=0[vcat]`);

  let finalVideoLabel = 'vcat';
  if (effectiveSrtPath) {
    const escSrt = escapeFilterPath(effectiveSrtPath);
    const fontName = process.platform === 'win32' ? 'Malgun Gothic' : 'Noto Sans CJK KR';
    filterParts.push(
      `[vcat]subtitles='${escSrt}':force_style='FontName=${fontName},FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Shadow=1,MarginV=36'[vsub]`
    );
    finalVideoLabel = 'vsub';
  }

  await fs.mkdir(path.dirname(outPath), { recursive: true });

  args.push(
    '-filter_complex', filterParts.join(';'),
    '-map', `[${finalVideoLabel}]`,
    '-map', `${images.length}:a`,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '23',
    '-pix_fmt', 'yuv420p',
    '-threads', '2',
    '-c:a', 'aac',
    '-b:a', '160k',
    '-shortest',
    '-movflags', '+faststart',
    outPath
  );

  console.log(`[Render] FFmpeg 렌더링 시작 -> ${outPath}`);
  await execFileAsync(ffmpeg, args, { maxBuffer: 20 * 1024 * 1024 });

  const stat = await fs.stat(outPath);
  const finalDur = await probeAudioDuration(outPath, ffprobe);
  console.log(`[Render] 완료! ${(stat.size / 1024 / 1024).toFixed(2)} MB, ${finalDur.toFixed(1)}초 -> ${outPath}`);
  return {
    outPath,
    sizeBytes: stat.size,
    durationSec: finalDur,
    width,
    height,
    imagesUsed: images.length,
    sceneDurations: usedDurations,
    srtSync,
  };
}

async function main() {
  const book = process.argv[2] || 'sonagi';
  if (book === 'sonagi') {
    await renderBookVideo({
      book: 'sonagi',
      imagesDir: path.join(ROOT, '05_export_for_edit', 'sonagi_pilot'),
      audioPath: path.join(ROOT, '06_voice_and_bgm', 'sonagi_full_gemini_tts.wav'),
      srtPath: path.join(ROOT, '07_subtitles', 'subtitles_sonagi_pilot.srt'),
      scriptPath: path.join(ROOT, '03_scripts', 'sonagi_full_script.md'),
      outPath: path.join(ROOT, '08_final_video', 'sonagi_pilot.mp4'),
    });
  } else if (book === 'heungbu') {
    await renderBookVideo({
      book: 'heungbu',
      imagesDir: path.join(ROOT, '05_export_for_edit', 'heungbu_pilot'),
      audioPath: path.join(ROOT, '06_voice_and_bgm', 'heungbu_gemini_tts.wav'),
      srtPath: path.join(ROOT, '07_subtitles', 'subtitles_heungbu_pilot.srt'),
      scriptPath: path.join(ROOT, '03_scripts', 'heungbu_full_script.md'),
      outPath: path.join(ROOT, '08_final_video', 'heungbu_pilot.mp4'),
    });
  } else {
    console.log('사용법: node scripts/render_video.mjs [sonagi|heungbu]');
    process.exit(1);
  }
}

export { renderBookVideo, resolveBinary, escapeFilterPath, computeSceneDurations, parseSceneWeights };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[Render] 오류:', err.message);
    process.exit(1);
  });
}

