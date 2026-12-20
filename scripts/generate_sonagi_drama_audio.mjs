import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT, pcmToWav, getMediaInfo } from './lib/media.mjs';
import { requireEnv } from './lib/env.mjs';

const SCRIPT_PATH = path.join(ROOT, '03_scripts', 'sonagi_dialogue_script.md');
const TRACKS_DIR = path.join(ROOT, '06_voice_and_bgm', 'sonagi_drama_tracks');
const MERGED_WAV = path.join(ROOT, '06_voice_and_bgm', 'sonagi_drama_full.wav');
const TIMELINE_JSON = path.join(TRACKS_DIR, 'timeline.json');

const VOICE_MAP = {
  '내레이션': { voice: 'Aoede', style: '조용하고 따뜻한 여성 내레이터 톤으로 짧게 읽어 주세요:' },
  '소년': { voice: 'Orus', style: '수줍고 순박한 열두 살 시골 소년 목소리로 자연스럽게 말해 주세요:' },
  '소녀': { voice: 'Leda', style: '맑고 부드러우며 살짝 장난기 있는 열두 살 소녀 목소리로 자연스럽게 말해 주세요:' },
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getRetryDelayMs(res, attempt) {
  const retryAfter = res.headers.get('retry-after');
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs > 0) return Math.min(60_000, secs * 1000 + 500);
  }
  const base = Math.min(32_000, 3000 * Math.pow(2, attempt - 1));
  const jitter = Math.floor(Math.random() * 1500);
  return base + jitter;
}

async function callGeminiAudio(apiKey, model, body) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  for (let attempt = 1; attempt <= 5; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      const json = await res.json();
      const b64 = json.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!b64) throw new Error('응답에 오디오 데이터가 없습니다.');
      return Buffer.from(b64, 'base64');
    }
    if (res.status === 429 || res.status >= 500) {
      const waitMs = getRetryDelayMs(res, attempt);
      console.warn(`  [재시도 ${attempt}/5] HTTP ${res.status}, ${(waitMs / 1000).toFixed(1)}초 대기...`);
      await sleep(waitMs);
      continue;
    }
    throw new Error(`Gemini TTS 오류 (${res.status}): ${await res.text()}`);
  }
  throw new Error('5회 재시도 후에도 실패했습니다 (무료 API 할당량 초과 가능).');
}

async function generateSingleClip(apiKey, model, speaker, text) {
  const cfg = VOICE_MAP[speaker];
  return callGeminiAudio(apiKey, model, {
    contents: [{ parts: [{ text: `${cfg.style}\n${text}` }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: cfg.voice } },
      },
    },
  });
}

async function generateMultiSpeakerScene(apiKey, model, sceneLines, styleNote) {
  // Uses Gemini multiSpeakerVoiceConfig to batch boy+girl dialogue into 1 single API call
  const transcript = sceneLines.map((l) => `${l.speaker}: ${l.text}`).join('\n');
  const prompt = `${styleNote}\n\n${transcript}`;
  return callGeminiAudio(apiKey, model, {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        multiSpeakerVoiceConfig: {
          speakerVoiceConfigs: [
            { speaker: '소년', voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE_MAP['소년'].voice } } },
            { speaker: '소녀', voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE_MAP['소녀'].voice } } },
          ],
        },
      },
    },
  });
}

async function parseDialogueScript(mdPath) {
  const raw = await fs.readFile(mdPath, 'utf8');
  const lines = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = line.trim().match(/^- \*\*\[(내레이션|소년|소녀)\]\*\*\s*(.+)$/);
    if (!m) continue;
    const speaker = m[1];
    const text = m[2].replace(/\*\([^)]*\)\*/g, '').replace(/\s+/g, ' ').trim();
    if (text) lines.push({ speaker, text });
  }
  return lines;
}

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const force = process.argv.includes('--force');
  const apiKey = await requireEnv('GEMINI_API_KEY');
  const model = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';
  const lines = await parseDialogueScript(SCRIPT_PATH);
  await fs.mkdir(TRACKS_DIR, { recursive: true });

  console.log(`「소나기」 드라마 대사 ${lines.length}줄 확인 (배치 멀티스피커 모드)`);

  // Plan: reuse existing individual clips 001..014; batch 015..018 (scene 3) & 019..022 (scene 4); single 023 narrator
  const segments = [];
  for (let i = 0; i < Math.min(14, lines.length); i++) {
    const num = String(i + 1).padStart(3, '0');
    segments.push({
      filename: `${num}_${lines[i].speaker}.wav`,
      type: 'single',
      speaker: lines[i].speaker,
      text: lines[i].text,
      lines: [lines[i]],
    });
  }
  if (lines.length >= 18) {
    segments.push({
      filename: '015_018_scene3_dialog.wav',
      type: 'multi',
      styleNote: '갑자기 소나기가 쏟아지는 수숫단 아래에서 열두 살 소년과 소녀가 따뜻하고 수줍게 대화하는 장면입니다. 자연스러운 호흡으로 연기해 주세요.',
      lines: lines.slice(14, 18),
    });
  }
  if (lines.length >= 22) {
    segments.push({
      filename: '019_022_scene4_dialog.wav',
      type: 'multi',
      styleNote: '비 갠 노을 아래 이별을 앞두고 열두 살 소년과 소녀가 애틋하고 조용하게 대화하는 장면입니다.',
      lines: lines.slice(18, 22),
    });
  }
  if (lines.length >= 23) {
    segments.push({
      filename: `023_${lines[22].speaker}.wav`,
      type: 'single',
      speaker: lines[22].speaker,
      text: lines[22].text,
      lines: [lines[22]],
    });
  }

  const pauseBuf = Buffer.alloc(Math.round(24000 * 0.45) * 2);
  const pcmChunks = [];
  const timelineClips = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const fpath = path.join(TRACKS_DIR, seg.filename);
    let pcm;

    if (!force && (await exists(fpath))) {
      const existing = await fs.readFile(fpath);
      pcm = existing.subarray(44);
      console.log(`[${i + 1}/${segments.length}] 재사용: ${seg.filename}`);
    } else {
      console.log(`[${i + 1}/${segments.length}] 생성 중 (${seg.type}): ${seg.filename}`);
      pcm =
        seg.type === 'multi'
          ? await generateMultiSpeakerScene(apiKey, model, seg.lines, seg.styleNote)
          : await generateSingleClip(apiKey, model, seg.speaker, seg.text);
      await fs.writeFile(fpath, pcmToWav(pcm, 24000, 1, 16));
      if (i < segments.length - 1) await sleep(2000);
    }

    const info = await getMediaInfo(fpath);
    pcmChunks.push(pcm);
    if (i < segments.length - 1) pcmChunks.push(pauseBuf);

    timelineClips.push({
      filename: seg.filename,
      type: seg.type,
      durationSec: info.durationSec,
      pauseAfterSec: i < segments.length - 1 ? 0.45 : 0,
      speaker: seg.speaker || 'multi',
      text: seg.text || seg.lines.map((l) => l.text).join(' '),
      lines: seg.lines,
    });
  }

  const merged = pcmToWav(Buffer.concat(pcmChunks), 24000, 1, 16);
  await fs.writeFile(MERGED_WAV, merged);
  const totalInfo = await getMediaInfo(MERGED_WAV);

  await fs.writeFile(
    TIMELINE_JSON,
    JSON.stringify({ totalDurationSec: totalInfo.durationSec, clips: timelineClips }, null, 2),
    'utf8'
  );

  console.log(`\n[Drama TTS] 완료! ${MERGED_WAV} (${totalInfo.durationSec.toFixed(1)}s, ${(merged.length / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`[Drama TTS] 타임라인 메타데이터 저장: ${TIMELINE_JSON}`);
}

main().catch((err) => {
  console.error('[Drama TTS] 오류:', err.message);
  process.exit(1);
});
