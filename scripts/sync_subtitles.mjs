import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const SKIP_TAGS = /^(BGM|SFX|화면|카메라|이미지|분위기|효과음|여백|CUT|컷)/i;
const META_HEADING_RE = /^##\s*(등장인물|보이스|QA|체크리스트|추천|편집|메모|이미지\s*에셋)/i;
const STRICT_TIME_RE = /^(\d{2}):(\d{2}):(\d{2}),(\d{3}) --> (\d{2}):(\d{2}):(\d{2}),(\d{3})$/;
const LENIENT_TIME_RE = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/;

const OUTRO_MARGIN_SEC = 0.15;
const DRIFT_THRESHOLD_RATIO = 0.04;
const MIN_GAP_MS = 80;
const IDEAL_GAP_MS = 100;
const IDEAL_MIN_CUE_MS = 800;
const DEFAULT_DRAMA_PAUSE_MS = 450;

function pad(n, width = 2) {
  return String(Math.max(0, Math.floor(n))).padStart(width, '0');
}

function formatSrtTime(ms) {
  const clamped = Math.max(0, Math.round(ms));
  const hours = Math.floor(clamped / 3_600_000);
  const minutes = Math.floor((clamped % 3_600_000) / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1000);
  const millis = clamped % 1000;
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)},${pad(millis, 3)}`;
}

function toMs(h, m, s, msStr) {
  const millis = Number(String(msStr).padEnd(3, '0').slice(0, 3));
  return ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + millis;
}

function formatSrtCues(cues) {
  return (
    cues
      .map(
        (cue, idx) =>
          `${idx + 1}\n${formatSrtTime(cue.startMs)} --> ${formatSrtTime(cue.endMs)}\n${cue.text.trim()}`
      )
      .join('\n\n') + '\n'
  );
}

async function fileExists(p) {
  if (!p) return false;
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function tryFfprobeDuration(bin, audioPath) {
  try {
    const { stdout } = await execFileAsync(bin, [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      audioPath,
    ]);
    const dur = Number.parseFloat(stdout.trim());
    if (Number.isFinite(dur) && dur > 0) {
      return dur;
    }
  } catch {
    // Fall through to next candidate or pure-JS WAV parser
  }
  return null;
}

/**
 * Pure-JS RIFF/WAVE header & chunk walker fallback.
 * Reads fmt and data chunks without loading the full audio payload into RAM.
 */
async function parseWavDuration(audioPath) {
  const fh = await fs.open(audioPath, 'r');
  try {
    const { size: fileSize } = await fh.stat();
    if (fileSize < 44) {
      throw new Error(`WAV file too small (${fileSize} bytes): ${audioPath}`);
    }

    const riffHeader = Buffer.alloc(12);
    const { bytesRead: headRead } = await fh.read(riffHeader, 0, 12, 0);
    if (headRead < 12) {
      throw new Error(`Incomplete RIFF header: ${audioPath}`);
    }

    const riffTag = riffHeader.toString('ascii', 0, 4);
    const waveTag = riffHeader.toString('ascii', 8, 12);
    if (riffTag !== 'RIFF' || waveTag !== 'WAVE') {
      throw new Error(`Not a valid RIFF/WAVE file (${riffTag}/${waveTag}): ${audioPath}`);
    }

    let byteRate = 0;
    let dataSize = null;
    let offset = 12;
    const chunkHead = Buffer.alloc(8);

    while (offset + 8 <= fileSize) {
      const { bytesRead } = await fh.read(chunkHead, 0, 8, offset);
      if (bytesRead < 8) break;

      const chunkId = chunkHead.toString('ascii', 0, 4);
      const chunkSize = chunkHead.readUInt32LE(4);
      const payloadOffset = offset + 8;

      if (chunkId === 'fmt ' && chunkSize >= 16) {
        const toRead = Math.min(chunkSize, 40, fileSize - payloadOffset);
        if (toRead >= 16) {
          const fmtBuf = Buffer.alloc(toRead);
          await fh.read(fmtBuf, 0, toRead, payloadOffset);
          const channels = fmtBuf.readUInt16LE(2);
          const sampleRate = fmtBuf.readUInt32LE(4);
          const headerByteRate = fmtBuf.readUInt32LE(8);
          const bitsPerSample = fmtBuf.readUInt16LE(14);
          if (headerByteRate > 0) {
            byteRate = headerByteRate;
          } else if (sampleRate > 0 && channels > 0 && bitsPerSample > 0) {
            byteRate = (sampleRate * channels * bitsPerSample) / 8;
          }
        }
      } else if (chunkId === 'data') {
        if (chunkSize === 0 || chunkSize === 0xffffffff) {
          dataSize = Math.max(0, fileSize - payloadOffset);
        } else {
          dataSize = chunkSize;
        }
      }

      if (byteRate > 0 && dataSize !== null) {
        break;
      }

      // RIFF chunks are word-aligned (padded to even byte boundary)
      const paddedSize = chunkSize + (chunkSize % 2);
      const nextOffset = payloadOffset + paddedSize;
      if (nextOffset <= offset) break;
      offset = nextOffset;
    }

    if (byteRate <= 0 || dataSize === null || dataSize <= 0) {
      throw new Error(`Missing or invalid WAV fmt/data chunk: ${audioPath}`);
    }

    const duration = dataSize / byteRate;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error(`Computed invalid WAV duration (${duration}): ${audioPath}`);
    }
    return duration;
  } finally {
    await fh.close();
  }
}

/**
 * Probe real audio duration in seconds.
 * Tries ffprobe first when available, then falls back to pure-JS WAV RIFF parsing.
 */
async function probeAudioDuration(audioPath, ffprobePath) {
  if (!audioPath || typeof audioPath !== 'string') {
    throw new Error('audioPath is required');
  }
  await fs.access(audioPath);

  const candidates = ffprobePath
    ? [ffprobePath]
    : process.platform === 'win32'
      ? [
          path.join(ROOT, 'tools', 'ffmpeg', 'ffprobe.exe'),
          path.join(ROOT, 'tools', 'ffmpeg', 'ffprobe'),
          'ffprobe',
        ]
      : [
          path.join(ROOT, 'tools', 'ffmpeg', 'ffprobe'),
          'ffprobe',
        ];

  for (const bin of candidates) {
    const dur = await tryFfprobeDuration(bin, audioPath);
    if (dur !== null) {
      return dur;
    }
  }

  try {
    return await parseWavDuration(audioPath);
  } catch (wavErr) {
    throw new Error(
      `Failed to probe audio duration for "${audioPath}" (ffprobe unavailable or failed; WAV fallback error: ${wavErr.message})`
    );
  }
}

/**
 * Validate SRT text structure, timestamps, non-overlapping order, cue text,
 * and optional audio duration alignment (overflow / severe drift).
 */
function validateSrt(srtText, audioDurationSec) {
  const errors = [];
  const warnings = [];
  const normalized = String(srtText ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();

  if (!normalized) {
    return {
      valid: false,
      cueCount: 0,
      maxEndSec: 0,
      errors: ['SRT content is empty'],
      warnings,
    };
  }

  const blocks = normalized.split(/\n[ \t]*\n+/);
  let prevEndMs = null;
  let maxEndMs = 0;

  blocks.forEach((block, i) => {
    const expectedIdx = i + 1;
    const lines = block.split('\n');
    const rawIdx = (lines[0] ?? '').trim();

    if (!/^\d+$/.test(rawIdx) || Number(rawIdx) !== expectedIdx) {
      errors.push(`Cue #${expectedIdx}: expected sequential 1-based index ${expectedIdx}, got "${rawIdx}"`);
    }

    const rawTime = (lines[1] ?? '').trim();
    const tm = rawTime.match(STRICT_TIME_RE);
    if (!tm) {
      errors.push(`Cue #${expectedIdx}: invalid timestamp format "${rawTime}" (expected HH:MM:SS,mmm --> HH:MM:SS,mmm)`);
    } else {
      const sh = Number(tm[1]);
      const sm = Number(tm[2]);
      const ss = Number(tm[3]);
      const sms = Number(tm[4]);
      const eh = Number(tm[5]);
      const em = Number(tm[6]);
      const es = Number(tm[7]);
      const ems = Number(tm[8]);

      if (sm >= 60 || ss >= 60 || em >= 60 || es >= 60) {
        errors.push(`Cue #${expectedIdx}: minutes/seconds out of range in "${rawTime}"`);
      } else {
        const startMs = ((sh * 60 + sm) * 60 + ss) * 1000 + sms;
        const endMs = ((eh * 60 + em) * 60 + es) * 1000 + ems;

        if (endMs <= startMs) {
          errors.push(`Cue #${expectedIdx}: end time (${formatSrtTime(endMs)}) must be after start time (${formatSrtTime(startMs)})`);
        }
        if (prevEndMs !== null && startMs < prevEndMs) {
          errors.push(
            `Cue #${expectedIdx}: overlapping timestamp (starts at ${formatSrtTime(startMs)} before previous cue ends at ${formatSrtTime(prevEndMs)})`
          );
        }

        prevEndMs = endMs;
        if (endMs > maxEndMs) {
          maxEndMs = endMs;
        }
      }
    }

    const cueText = lines.slice(2).join('\n').trim();
    if (!cueText) {
      errors.push(`Cue #${expectedIdx}: empty cue text`);
    }
  });

  const maxEndSec = Number((maxEndMs / 1000).toFixed(3));

  if (typeof audioDurationSec === 'number' && Number.isFinite(audioDurationSec) && audioDurationSec > 0) {
    const overflowLimitMs = Math.round((audioDurationSec + 0.5) * 1000);
    const underflowLimitMs = Math.round(audioDurationSec * 0.65 * 1000);
    if (maxEndMs > overflowLimitMs) {
      const overflowSec = (maxEndSec - audioDurationSec).toFixed(2);
      errors.push(
        `Audio overflow: subtitles end at ${maxEndSec.toFixed(2)}s, exceeding audio duration ${audioDurationSec.toFixed(2)}s by +${overflowSec}s`
      );
    } else if (blocks.length > 0 && maxEndMs < underflowLimitMs) {
      const pct = ((maxEndSec / audioDurationSec) * 100).toFixed(1);
      warnings.push(
        `Audio drift/underflow: subtitles end early at ${maxEndSec.toFixed(2)}s (${pct}% of ${audioDurationSec.toFixed(2)}s audio duration)`
      );
    }
  }

  return {
    valid: errors.length === 0 && blocks.length > 0,
    cueCount: blocks.length,
    maxEndSec,
    errors,
    warnings,
  };
}

function parseSrtCues(srtText) {
  const normalized = String(srtText ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!normalized) return [];

  const blocks = normalized.split(/\n[ \t]*\n+/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const timeLineIdx = lines.findIndex((l) => LENIENT_TIME_RE.test(l.trim()));
    if (timeLineIdx === -1) continue;
    const m = lines[timeLineIdx].trim().match(LENIENT_TIME_RE);
    const startMs = toMs(m[1], m[2], m[3], m[4]);
    const endMs = toMs(m[5], m[6], m[7], m[8]);
    const text = lines
      .slice(timeLineIdx + 1)
      .join('\n')
      .trim();
    if (!text) continue;
    cues.push({ startMs, endMs, text });
  }
  return cues;
}

function cleanSpokenText(raw) {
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

function parseSpokenLinesFromScript(mdText) {
  const lines = String(mdText ?? '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/);
  const spoken = [];
  let inBlock = false;
  let inMetaSection = false;

  for (const rawLine of lines) {
    const t = rawLine.trim();
    if (!t) continue;

    if (t.startsWith('##')) {
      inBlock = false;
      inMetaSection = META_HEADING_RE.test(t);
      continue;
    }

    if (inMetaSection) continue;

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

    // 1) Block-style speaker tag on its own line (e.g. **[내레이션]**)
    const blockTag =
      t.match(/^(?:[-*]\s*)?\*\*\[([^\]]+)\]\*\*\s*$/) ||
      t.match(/^(?:[-*]\s*)?\[([^\]]+)\]\s*$/);
    if (blockTag) {
      const tag = blockTag[1].trim();
      inBlock = !SKIP_TAGS.test(tag);
      continue;
    }

    // 2) Same-line speaker tag with text (e.g. - **[흥부]** "...")
    const inlineTag =
      t.match(/^(?:[-*]\s*)?\*\*\[([^\]]+)\]\*\*\s*(.+)$/) ||
      t.match(/^(?:[-*]\s*)?\[([^\]]+)\]\s*(.+)$/);
    if (inlineTag) {
      const tag = inlineTag[1].trim();
      inBlock = false;
      if (SKIP_TAGS.test(tag)) continue;
      const content = cleanSpokenText(inlineTag[2]);
      if (content) {
        spoken.push({ speaker: tag, text: content });
      }
      continue;
    }

    // Non-speaker bullet metadata (e.g. - **이미지:** ..., - **컷 마커:** ...)
    if (/^[-*]\s*\*\*/.test(t)) {
      inBlock = false;
      continue;
    }

    // 3) Continuation paragraph inside a block-style speaker section
    if (inBlock) {
      const content = cleanSpokenText(t);
      if (content) {
        spoken.push({ speaker: '내레이션', text: content });
      }
    }
  }

  return spoken;
}

/**
 * Split overly long multi-sentence narration lines into readable subtitle cues
 * while keeping single-sentence lines intact.
 */
function splitLongSpokenLines(lines, maxChars = 65) {
  const result = [];
  for (const item of lines) {
    const text = item.text.trim();
    if (text.length <= maxChars) {
      result.push(text);
      continue;
    }
    const sentences = text
      .split(/(?<=[.?!…])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (sentences.length <= 1) {
      result.push(text);
      continue;
    }

    // Merge very tiny fragments (< 12 chars) with neighbors so cues remain readable
    const merged = [];
    for (const s of sentences) {
      if (merged.length > 0 && (s.length < 12 || merged[merged.length - 1].length + 1 + s.length <= maxChars)) {
        merged[merged.length - 1] = `${merged[merged.length - 1]} ${s}`;
      } else {
        merged.push(s);
      }
    }
    result.push(...merged);
  }
  return result;
}

function parseCsv(csvText) {
  const text = String(csvText ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  return rows
    .slice(1)
    .filter((r) => r.some((cell) => cell.trim() !== ''))
    .map((r) => {
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = (r[idx] ?? '').trim();
      });
      return obj;
    });
}

function textWeight(text) {
  const cleaned = String(text ?? '').trim();
  const nonWs = cleaned.replace(/\s+/g, '').length;
  const punctBonus = (cleaned.match(/[.?!,…]|[—–]/g) || []).length * 2;
  return Math.max(1, nonWs + punctBonus);
}

/**
 * Proportionally allocate cue start/end timings across [0, targetEndMs]
 * with guaranteed >= MIN_GAP_MS separation, readable minimum cue duration,
 * exact integer-ms reconciliation, and zero overlaps.
 */
function allocateCueTimings(texts, weights, audioDurationSec) {
  const n = texts.length;
  if (n === 0) return [];

  const audioMs = Math.max(100, Math.round(audioDurationSec * 1000));
  const marginMs = audioMs > 400 ? Math.round(OUTRO_MARGIN_SEC * 1000) : 0;
  const targetEndMs = Math.max(100, audioMs - marginMs);

  // Choose gap >= 80ms whenever physically feasible
  let gapMs = 0;
  if (n > 1) {
    const avgSlot = targetEndMs / n;
    const preferredGap = avgSlot >= 600 ? IDEAL_GAP_MS : MIN_GAP_MS;
    const maxFeasibleGap = Math.floor((targetEndMs - n * 50) / (n - 1));
    if (maxFeasibleGap >= MIN_GAP_MS) {
      gapMs = Math.min(preferredGap, maxFeasibleGap);
    } else {
      gapMs = Math.max(0, maxFeasibleGap);
    }
  }

  const totalGapMs = (n - 1) * gapMs;
  const speakBudgetMs = Math.max(n, targetEndMs - totalGapMs);
  const avgCueMs = speakBudgetMs / n;

  // Enforce readable minimum duration while preserving weight proportionality
  const minDurMs = Math.max(
    1,
    Math.min(IDEAL_MIN_CUE_MS, Math.floor(avgCueMs * 0.6), Math.floor(speakBudgetMs / n))
  );
  const distributableMs = Math.max(0, speakBudgetMs - n * minDurMs);

  const safeWeights = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 1));
  const weightSum = safeWeights.reduce((acc, w) => acc + w, 0);

  // Largest-remainder distribution for exact ms reconciliation
  const rawExtras = safeWeights.map((w) => (w / weightSum) * distributableMs);
  const floorExtras = rawExtras.map((v) => Math.floor(v));
  let remainder = distributableMs - floorExtras.reduce((acc, v) => acc + v, 0);

  const fracOrder = rawExtras
    .map((v, idx) => ({ idx, frac: v - floorExtras[idx] }))
    .sort((a, b) => b.frac - a.frac);

  for (let k = 0; k < remainder && k < fracOrder.length; k++) {
    floorExtras[fracOrder[k].idx] += 1;
  }

  const cues = [];
  let cursor = 0;
  for (let i = 0; i < n; i++) {
    const durMs = Math.max(1, minDurMs + floorExtras[i]);
    const startMs = cursor;
    const endMs = startMs + durMs;
    cues.push({ startMs, endMs, text: texts[i] });
    cursor = endMs + gapMs;
  }

  return cues;
}

async function resolveTrackLines({ tracksDir, wavFiles, scriptPath, srtPath }) {
  // 1. Prefer TRACK_LIST.csv inside tracksDir (generated by drama/multivoice TTS scripts)
  const csvPath = path.join(tracksDir, 'TRACK_LIST.csv');
  if (await fileExists(csvPath)) {
    const csvRaw = await fs.readFile(csvPath, 'utf8');
    const rows = parseCsv(csvRaw);
    if (rows.length > 0) {
      const byFilename = new Map();
      const byClip = new Map();
      for (const row of rows) {
        const text = cleanSpokenText(row.text || row.line || '');
        if (!text) continue;
        if (row.filename) byFilename.set(row.filename.toLowerCase(), text);
        if (row.clip) byClip.set(Number.parseInt(row.clip, 10), text);
      }

      const matched = wavFiles.map((fname) => {
        const direct = byFilename.get(fname.toLowerCase());
        if (direct) return direct;
        const numMatch = fname.match(/^(\d+)/);
        if (numMatch) {
          return byClip.get(Number.parseInt(numMatch[1], 10)) || null;
        }
        return null;
      });
      if (matched.every(Boolean)) {
        return matched;
      }
    }
  }

  // 2. Try scriptPath spoken lines
  if (await fileExists(scriptPath)) {
    const mdRaw = await fs.readFile(scriptPath, 'utf8');
    const spoken = parseSpokenLinesFromScript(mdRaw);
    if (spoken.length === wavFiles.length) {
      return spoken.map((s) => s.text);
    }
    if (spoken.length > wavFiles.length) {
      // Map by 1-based leading clip number when valid
      const clipNums = wavFiles.map((f) => {
        const m = f.match(/^(\d+)/);
        return m ? Number.parseInt(m[1], 10) : -1;
      });
      if (clipNums.every((n) => n >= 1 && n <= spoken.length)) {
        return clipNums.map((n) => spoken[n - 1].text);
      }
    }
  }

  // 3. Try existing srtPath cues when cue count matches wavFiles
  if (await fileExists(srtPath)) {
    const srtRaw = await fs.readFile(srtPath, 'utf8');
    const cues = parseSrtCues(srtRaw);
    if (cues.length === wavFiles.length) {
      return cues.map((c) => c.text);
    }
  }

  return null;
}

async function buildTrackSyncedCues({ tracksDir, wavFiles, texts, audioDurationSec, ffprobePath }) {
  const trackDursMs = [];
  for (const fname of wavFiles) {
    const durSec = await probeAudioDuration(path.join(tracksDir, fname), ffprobePath);
    trackDursMs.push(Math.max(100, Math.round(durSec * 1000)));
  }

  const n = wavFiles.length;
  const audioMs = Math.max(100, Math.round(audioDurationSec * 1000));
  const totalTrackMs = trackDursMs.reduce((a, b) => a + b, 0);
  const extraMs = audioMs - totalTrackMs;

  // If tracks + minimum inter-line gaps exceed merged audio, fall back to track-weighted proportional fit
  if (n > 1 && extraMs < (n - 1) * MIN_GAP_MS) {
    return allocateCueTimings(texts, trackDursMs, audioDurationSec);
  }

  if (n === 1) {
    const maxEnd = audioMs > 300 ? audioMs - Math.round(OUTRO_MARGIN_SEC * 1000) : audioMs;
    const endMs = Math.min(trackDursMs[0], Math.max(100, maxEnd));
    return [{ startMs: 0, endMs, text: texts[0] }];
  }

  // Infer inter-line pause padding matching the merged audio:
  // generate_sonagi_drama_audio.mjs appends 0.45s after every clip (N pauses total),
  // while other mergers may insert pauses only between clips (N-1 pauses total).
  let gapMs;
  const gapIfTrailing = extraMs / n;
  const gapIfBetweenOnly = extraMs / (n - 1);

  if (gapIfTrailing >= MIN_GAP_MS) {
    const distBetweenTo450 = Math.abs(gapIfBetweenOnly - DEFAULT_DRAMA_PAUSE_MS);
    const distTrailingTo450 = Math.abs(gapIfTrailing - DEFAULT_DRAMA_PAUSE_MS);
    if (distBetweenTo450 <= 25 && distTrailingTo450 > 25) {
      gapMs = Math.round(gapIfBetweenOnly);
    } else {
      gapMs = Math.floor(gapIfTrailing);
    }
  } else {
    gapMs = Math.floor(gapIfBetweenOnly);
  }

  const cues = [];
  let cursor = 0;
  for (let i = 0; i < n; i++) {
    const startMs = cursor;
    let endMs = startMs + trackDursMs[i];
    if (i === n - 1 && endMs > audioMs) {
      endMs = Math.max(startMs + 100, audioMs);
    }
    cues.push({ startMs, endMs, text: texts[i] });
    cursor = endMs + gapMs;
  }

  return cues;
}

/**
 * Synchronize or generate SRT subtitles aligned to the actual probed audio duration.
 *
 * Modes (in priority order):
 * - Mode A ('tracks'): tracksDir has numbered .wav files matching spoken lines
 * - Mode B ('srt'): existing srtPath is validated and proportionally re-timed if overflowing or drifting > 4%
 * - Mode C ('script'): srtPath missing, generates text-length-proportional SRT from markdown scriptPath
 */
async function syncSrtToAudio({ srtPath, audioPath, outPath, ffprobePath, scriptPath, tracksDir } = {}) {
  const audioDurationSec = await probeAudioDuration(audioPath, ffprobePath);
  const roundedAudioDur = Number(audioDurationSec.toFixed(3));

  const srtExists = await fileExists(srtPath);
  let existingSrtRaw = null;
  let existingCues = [];
  let originalEndSec = null;

  if (srtExists) {
    existingSrtRaw = await fs.readFile(srtPath, 'utf8');
    existingCues = parseSrtCues(existingSrtRaw);
    if (existingCues.length > 0) {
      const maxEndMs = Math.max(...existingCues.map((c) => c.endMs));
      originalEndSec = Number((maxEndMs / 1000).toFixed(3));
    }
  }

  const defaultOutPath =
    outPath ||
    srtPath ||
    path.join(path.dirname(audioPath), `${path.basename(audioPath, path.extname(audioPath))}.srt`);

  const writeSrt = async (content) => {
    await fs.mkdir(path.dirname(defaultOutPath), { recursive: true });
    await fs.writeFile(defaultOutPath, content, 'utf8');
  };

  // Mode A: tracksDir with numbered .wav files matching spoken lines
  if (tracksDir && (await fileExists(tracksDir))) {
    const stat = await fs.stat(tracksDir);
    if (stat.isDirectory()) {
      const entries = await fs.readdir(tracksDir);
      const wavFiles = entries
        .filter((f) => /^\d+.*\.wav$/i.test(f))
        .sort((a, b) => {
          const na = Number.parseInt(a.match(/^(\d+)/)[1], 10);
          const nb = Number.parseInt(b.match(/^(\d+)/)[1], 10);
          if (na !== nb) return na - nb;
          return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
        });

      if (wavFiles.length > 0) {
        const matchedTexts = await resolveTrackLines({
          tracksDir,
          wavFiles,
          scriptPath,
          srtPath,
        });

        if (matchedTexts && matchedTexts.length === wavFiles.length) {
          const cues = await buildTrackSyncedCues({
            tracksDir,
            wavFiles,
            texts: matchedTexts,
            audioDurationSec,
            ffprobePath,
          });
          const srtOut = formatSrtCues(cues);
          await writeSrt(srtOut);
          const syncedEndSec = Number((cues[cues.length - 1].endMs / 1000).toFixed(3));
          return {
            outPath: defaultOutPath,
            audioDurationSec: roundedAudioDur,
            originalEndSec,
            syncedEndSec,
            cueCount: cues.length,
            mode: 'tracks',
            adjusted: true,
          };
        }
      }
    }
  }

  // Mode B: existing srtPath
  if (srtExists && existingCues.length > 0) {
    const validation = validateSrt(existingSrtRaw, audioDurationSec);
    const origMaxEndMs = Math.max(...existingCues.map((c) => c.endMs));
    const audioMs = Math.round(audioDurationSec * 1000);
    const targetMaxEndMs = audioMs > 400 ? audioMs - Math.round(OUTRO_MARGIN_SEC * 1000) : audioMs;
    const exceedsTargetEnd = origMaxEndMs > targetMaxEndMs;
    const driftRatio = Math.abs(origMaxEndMs - audioMs) / audioMs;
    const exceedsDrift = driftRatio > DRIFT_THRESHOLD_RATIO;
    const needsAdjust = exceedsTargetEnd || exceedsDrift || !validation.valid;

    if (!needsAdjust) {
      if (path.resolve(defaultOutPath) !== path.resolve(srtPath)) {
        await writeSrt(existingSrtRaw);
      }
      return {
        outPath: defaultOutPath,
        audioDurationSec: roundedAudioDur,
        originalEndSec,
        syncedEndSec: originalEndSec,
        cueCount: existingCues.length,
        mode: 'srt',
        adjusted: false,
      };
    }

    // Blend text-length weight (60%) and original-cue duration weight (40%)
    const textWeights = existingCues.map((c) => textWeight(c.text));
    const textWeightSum = textWeights.reduce((a, b) => a + b, 0);
    const origDurs = existingCues.map((c) => Math.max(0, c.endMs - c.startMs));
    const origDurSum = origDurs.reduce((a, b) => a + b, 0);

    const blendedWeights = existingCues.map((_, i) => {
      const nt = textWeights[i] / textWeightSum;
      if (origDurSum > 0) {
        const no = origDurs[i] / origDurSum;
        return 0.6 * nt + 0.4 * no;
      }
      return nt;
    });

    const retimed = allocateCueTimings(
      existingCues.map((c) => c.text),
      blendedWeights,
      audioDurationSec
    );
    const srtOut = formatSrtCues(retimed);
    await writeSrt(srtOut);
    const syncedEndSec = Number((retimed[retimed.length - 1].endMs / 1000).toFixed(3));
    return {
      outPath: defaultOutPath,
      audioDurationSec: roundedAudioDur,
      originalEndSec,
      syncedEndSec,
      cueCount: retimed.length,
      mode: 'srt',
      adjusted: true,
    };
  }

  // Mode C: scriptPath fallback when srtPath is missing (or empty)
  if (scriptPath && (await fileExists(scriptPath))) {
    const mdRaw = await fs.readFile(scriptPath, 'utf8');
    const parsedLines = parseSpokenLinesFromScript(mdRaw);
    const cueTexts = splitLongSpokenLines(parsedLines);
    if (cueTexts.length === 0) {
      throw new Error(`No spoken lines extracted from script: ${scriptPath}`);
    }

    const weights = cueTexts.map((t) => textWeight(t));
    const cues = allocateCueTimings(cueTexts, weights, audioDurationSec);
    const srtOut = formatSrtCues(cues);
    await writeSrt(srtOut);
    const syncedEndSec = Number((cues[cues.length - 1].endMs / 1000).toFixed(3));
    return {
      outPath: defaultOutPath,
      audioDurationSec: roundedAudioDur,
      originalEndSec,
      syncedEndSec,
      cueCount: cues.length,
      mode: 'script',
      adjusted: true,
    };
  }

  throw new Error(
    `Cannot sync subtitles: provide an existing tracksDir, srtPath, or scriptPath (got srtPath=${srtPath || 'none'}, scriptPath=${scriptPath || 'none'}, tracksDir=${tracksDir || 'none'})`
  );
}

function parseCliArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--audio') {
      opts.audioPath = argv[++i];
    } else if (arg === '--srt') {
      opts.srtPath = argv[++i];
    } else if (arg === '--script') {
      opts.scriptPath = argv[++i];
    } else if (arg === '--tracks' || arg === '--tracks-dir') {
      opts.tracksDir = argv[++i];
    } else if (arg === '--out') {
      opts.outPath = argv[++i];
    } else if (arg === '--ffprobe') {
      opts.ffprobePath = argv[++i];
    }
  }
  return opts;
}

async function runCli() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help || !opts.audioPath) {
    console.log(
      'Usage: node scripts/sync_subtitles.mjs --audio <wav> [--srt <srt>] [--script <md>] [--tracks <dir>] [--out <srt>] [--ffprobe <path>]'
    );
    process.exit(opts.help ? 0 : 1);
  }

  const result = await syncSrtToAudio(opts);
  const outRaw = await fs.readFile(result.outPath, 'utf8');
  const validation = validateSrt(outRaw, result.audioDurationSec);

  console.log(JSON.stringify({ ...result, validation }, null, 2));
  if (!validation.valid) {
    console.error('[SyncSRT] Validation failed:', validation.errors.join('; '));
    process.exit(1);
  }
}

export { probeAudioDuration, validateSrt, syncSrtToAudio };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch((err) => {
    console.error('[SyncSRT] Error:', err.message);
    process.exit(1);
  });
}
