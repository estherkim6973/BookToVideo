import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT, getMediaInfo } from './lib/media.mjs';
import { buildProportionalSrt, buildClipSyncedSrt, validateSrt } from './lib/srt.mjs';

const SRT_DIR = path.join(ROOT, '07_subtitles');
const SKIP_TAGS = /^(BGM|SFX|화면|카메라|이미지|분위기|여백|CUT|컷)/i;

// Exact spoken text used when scripts/generate_tts_gemini.mjs created heungbu_gemini_tts.wav
const HEUNGBU_SHORT_TEXT =
  '옛날 어느 마을에 마음씨 고약한 형 놀부와, 가난하지만 착한 동생 흥부가 살았습니다. ' +
  '흥부가 굶주린 식구들을 위해 쌀을 빌리러 갔다가, 형수에게 밥주걱으로 뺨을 맞고 쫓겨났죠! ' +
  '어느 봄날, 흥부네 처마 밑에서 아기 제비가 다리가 부러져 떨어졌습니다. ' +
  '흥부가 정성껏 다리를 싸매 주자, 다음 해 봄 제비는 고마움의 표시로 박씨 하나를 물어다 주었습니다. ' +
  '흥부가 신나게 박을 타자, 세상에! 쌀과 황금, 비단이 폭포처럼 쏟아져 나왔습니다! ' +
  '욕심쟁이 놀부는 일부러 제비 다리를 부러뜨려 박씨를 얻었지만, 박 속에선 도깨비들이 우르르 튀어나와 집안을 쑥대밭으로 만들어 버렸죠. ' +
  '결국 잘못을 빈 놀부를 흥부가 따뜻하게 안아 주며, 착하게 살면 복이 온다는 기분 좋은 이야기가 마무리됩니다.';

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function cleanLine(text) {
  return String(text || '')
    .replace(/\*\([^)]*\)\*\s*/g, '')
    .replace(/\([^)]*정적[^)]*\)/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/^[""'"\s]+|[""'"\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitIntoSubtitleChunks(text, maxChars = 34) {
  const sentences = text
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks = [];
  for (const sentence of sentences) {
    if (sentence.length <= maxChars) {
      chunks.push(sentence);
      continue;
    }
    const parts = sentence.split(/(?<=,)\s+/);
    let current = '';
    for (const part of parts) {
      const candidate = current ? `${current} ${part}` : part;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        if (current) chunks.push(current);
        if (part.length <= maxChars) {
          current = part;
        } else {
          // Wrap overly long clause on whitespace
          const words = part.split(/\s+/);
          let line = '';
          for (const w of words) {
            const next = line ? `${line} ${w}` : w;
            if (next.length <= maxChars) {
              line = next;
            } else {
              if (line) chunks.push(line);
              line = w;
            }
          }
          current = line;
        }
      }
    }
    if (current) chunks.push(current);
  }
  return chunks.filter(Boolean);
}

function extractSpokenBlocks(markdown, { includeSpeakerPrefix = false } = {}) {
  const lines = markdown.split(/\r?\n/);
  const spoken = [];
  let activeSpeaker = null;

  for (const rawLine of lines) {
    const t = rawLine.trim();
    if (!t) {
      if (activeSpeaker && spoken.length > 0) {
        // Blank line keeps block alive until next heading/meta line
      }
      continue;
    }
    if (
      t.startsWith('#') ||
      t.startsWith('---') ||
      t.startsWith('>') ||
      t.startsWith('|') ||
      t.startsWith('```') ||
      t.startsWith('*(') ||
      t.startsWith('- **컷 마커') ||
      t.startsWith('- **이미지') ||
      t.startsWith('- **파일') ||
      t.startsWith('- **움직임')
    ) {
      activeSpeaker = null;
      continue;
    }

    // Block heading like **[내레이션]** on its own line
    const blockMatch = t.match(/^\*\*\[([^\]]+)\]\*\*$/);
    if (blockMatch) {
      const tag = blockMatch[1].trim();
      activeSpeaker = SKIP_TAGS.test(tag) ? null : tag;
      continue;
    }

    // Inline line like - **[내레이션]** text or **[흥부]** text
    const inlineMatch =
      t.match(/^(?:[-*]\s*)?\*\*\[([^\]]+)\]\*\*\s*(.+)$/) ||
      t.match(/^(?:[-*]\s*)?\[([^\]]+)\]\s*(.+)$/);
    if (inlineMatch) {
      const tag = inlineMatch[1].trim();
      if (SKIP_TAGS.test(tag)) {
        activeSpeaker = null;
        continue;
      }
      activeSpeaker = null;
      const cleaned = cleanLine(inlineMatch[2]);
      if (cleaned) {
        spoken.push(includeSpeakerPrefix && tag !== '내레이션' ? `[${tag}] ${cleaned}` : cleaned);
      }
      continue;
    }

    if (activeSpeaker) {
      const cleaned = cleanLine(t);
      if (cleaned) {
        spoken.push(includeSpeakerPrefix && activeSpeaker !== '내레이션' ? `[${activeSpeaker}] ${cleaned}` : cleaned);
      }
    }
  }
  return spoken;
}

async function writeAndVerifySrt(outPath, srtContent, label) {
  const res = validateSrt(srtContent);
  if (!res.ok) {
    throw new Error(`[SRT 검증 실패: ${label}] ${res.errors.join(' | ')}`);
  }
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, srtContent, 'utf8');
  console.log(`[SRT] ${label} 저장 & 검증 완료 (${res.count}개 자막) -> ${outPath}`);
}

async function buildSonagiYadam() {
  const audioPath = path.join(ROOT, '06_voice_and_bgm', 'sonagi_full_gemini_tts.wav');
  const scriptPath = path.join(ROOT, '03_scripts', 'sonagi_full_script.md');
  const outPath = path.join(SRT_DIR, 'subtitles_sonagi_yadam.srt');
  const info = await getMediaInfo(audioPath);
  const md = await fs.readFile(scriptPath, 'utf8');
  const blocks = extractSpokenBlocks(md, { includeSpeakerPrefix: false });
  const sentences = splitIntoSubtitleChunks(blocks.join(' '), 34);
  const srt = buildProportionalSrt(sentences, info.durationSec, { startOffset: 0.4, endMargin: 0.8 });
  await writeAndVerifySrt(outPath, srt, 'sonagi_yadam');
}

async function buildHeungbuYadam() {
  const fullAudio = path.join(ROOT, '06_voice_and_bgm', 'heungbu_full_gemini_tts.wav');
  const shortAudio = path.join(ROOT, '06_voice_and_bgm', 'heungbu_gemini_tts.wav');
  const outPath = path.join(SRT_DIR, 'subtitles_heungbu_yadam.srt');

  const useFull = await exists(fullAudio);
  const audioPath = useFull ? fullAudio : shortAudio;
  const info = await getMediaInfo(audioPath);

  let sentences;
  if (useFull) {
    const md = await fs.readFile(path.join(ROOT, '03_scripts', 'heungbu_full_script.md'), 'utf8');
    const blocks = extractSpokenBlocks(md, { includeSpeakerPrefix: false });
    sentences = splitIntoSubtitleChunks(blocks.join(' '), 32);
    console.log(`[SRT] heungbu_yadam: 풀 오디오(${info.durationSec.toFixed(1)}s) 기준으로 대본 자막 생성`);
  } else {
    sentences = splitIntoSubtitleChunks(HEUNGBU_SHORT_TEXT, 32);
    console.log(`[SRT] heungbu_yadam: 단축 오디오(${info.durationSec.toFixed(1)}s) 실제 대사에 맞춰 자막 생성`);
  }

  const srt = buildProportionalSrt(sentences, info.durationSec, { startOffset: 0.3, endMargin: 0.6 });
  await writeAndVerifySrt(outPath, srt, 'heungbu_yadam');
}

async function buildSonagiDrama() {
  const tracksDir = path.join(ROOT, '06_voice_and_bgm', 'sonagi_drama_tracks');
  const timelinePath = path.join(tracksDir, 'timeline.json');
  const outPath = path.join(SRT_DIR, 'subtitles_sonagi_drama.srt');

  if (await exists(timelinePath)) {
    const timeline = JSON.parse(await fs.readFile(timelinePath, 'utf8'));
    const entries = [];
    for (const item of timeline.clips || []) {
      const pause = item.pauseAfterSec !== undefined ? item.pauseAfterSec : 0.45;
      if (Array.isArray(item.lines) && item.lines.length > 0) {
        const subTotalWeight = item.lines.reduce((s, l) => s + Math.max(2, l.text.replace(/\s+/g, '').length), 0);
        for (let k = 0; k < item.lines.length; k++) {
          const l = item.lines[k];
          const w = Math.max(2, l.text.replace(/\s+/g, '').length);
          const share = (w / subTotalWeight) * item.durationSec;
          const prefix = l.speaker && l.speaker !== '내레이션' ? `[${l.speaker}] ` : '';
          entries.push({
            text: `${prefix}${l.text}`,
            durationSec: share,
            pauseAfterSec: k === item.lines.length - 1 ? pause : 0.08,
          });
        }
      } else {
        const prefix = item.speaker && item.speaker !== '내레이션' ? `[${item.speaker}] ` : '';
        entries.push({ text: `${prefix}${item.text}`, durationSec: item.durationSec, pauseAfterSec: pause });
      }
    }
    const srt = buildClipSyncedSrt(entries);
    await writeAndVerifySrt(outPath, srt, 'sonagi_drama (timeline.json)');
    return;
  }

  // Fallback: pair dialogue script lines with individual numbered .wav clips
  const md = await fs.readFile(path.join(ROOT, '03_scripts', 'sonagi_dialogue_script.md'), 'utf8');
  const lines = [];
  for (const rawLine of md.split(/\r?\n/)) {
    const m = rawLine.trim().match(/^- \*\*\[(내레이션|소년|소녀)\]\*\*\s*(.+)$/);
    if (!m) continue;
    const text = cleanLine(m[2]);
    if (text) lines.push({ speaker: m[1], text });
  }

  const wavFiles = (await fs.readdir(tracksDir))
    .filter((f) => /^\d{3}_.+\.wav$/i.test(f))
    .sort();
  if (wavFiles.length === 0) {
    throw new Error('sonagi_drama_tracks 폴더에 WAV 클립이 없습니다.');
  }

  const entries = [];
  for (let i = 0; i < wavFiles.length; i++) {
    const clipInfo = await getMediaInfo(path.join(tracksDir, wavFiles[i]));
    const scriptLine = lines[i];
    const text = scriptLine
      ? `${scriptLine.speaker !== '내레이션' ? `[${scriptLine.speaker}] ` : ''}${scriptLine.text}`
      : wavFiles[i];
    entries.push({ text, durationSec: clipInfo.durationSec, pauseAfterSec: 0.45 });
  }

  const srt = buildClipSyncedSrt(entries);
  await writeAndVerifySrt(outPath, srt, `sonagi_drama (${wavFiles.length} clips)`);
}

async function main() {
  const target = process.argv[2] || 'all';
  if (target === 'sonagi_yadam') {
    await buildSonagiYadam();
  } else if (target === 'heungbu_yadam') {
    await buildHeungbuYadam();
  } else if (target === 'sonagi_drama') {
    await buildSonagiDrama();
  } else if (target === 'all') {
    await buildSonagiYadam();
    await buildHeungbuYadam();
    if (await exists(path.join(ROOT, '06_voice_and_bgm', 'sonagi_drama_tracks'))) {
      await buildSonagiDrama();
    }
  } else {
    console.log('사용법: node scripts/build_synced_srt.mjs [sonagi_yadam|heungbu_yadam|sonagi_drama|all]');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[SRT] 오류:', err.message);
  process.exit(1);
});
