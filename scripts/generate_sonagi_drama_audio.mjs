import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SCRIPT_PATH = path.join(ROOT, '03_scripts', 'sonagi_dialogue_script.md');
const TRACKS_DIR = path.join(ROOT, '06_voice_and_bgm', 'sonagi_drama_tracks');
const MERGED_WAV = path.join(ROOT, '06_voice_and_bgm', 'sonagi_drama_full.wav');

const VOICE_MAP = {
  '내레이션': { voice: 'Aoede', style: '조용하고 따뜻한 여성 내레이터 톤으로 짧게 읽어 주세요:' },
  '소년': { voice: 'Orus', style: '수줍고 순박한 열두 살 시골 소년 목소리로 자연스럽게 말해 주세요:' },
  '소녀': { voice: 'Leda', style: '맑고 부드러우며 살짝 장난기 있는 열두 살 소녀 목소리로 자연스럽게 말해 주세요:' },
};

async function loadEnv() {
  const candidates = [
    path.join(process.env.USERPROFILE || os.homedir(), '.booktovideo.env'),
    path.join(ROOT, '.env'),
  ];
  for (const p of candidates) {
    try {
      const raw = await fs.readFile(p, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        const t = line.trim();
        if (!t || t.startsWith('#')) continue;
        const eq = t.indexOf('=');
        if (eq === -1) continue;
        const k = t.slice(0, eq).trim();
        const v = t.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        if (!(k in process.env)) process.env[k] = v;
      }
      return;
    } catch {}
  }
}

function pcmToWav(pcmBuf, sampleRate = 24000, channels = 1, bitDepth = 16) {
  const byteRate = (sampleRate * channels * bitDepth) / 8;
  const blockAlign = (channels * bitDepth) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitDepth, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuf.length, 40);
  return Buffer.concat([header, pcmBuf]);
}

async function parseDialogueScript(mdPath) {
  const raw = await fs.readFile(mdPath, 'utf8');
  const lines = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = line.trim().match(/^- \*\*\[(내레이션|소년|소녀)\]\*\*\s*(.+)$/);
    if (!m) continue;
    const speaker = m[1];
    // Strip parenthetical stage directions like *(돌을 톡 던지며)*
    const text = m[2].replace(/\*\([^)]*\)\*/g, '').replace(/\s+/g, ' ').trim();
    if (text) lines.push({ speaker, text });
  }
  return lines;
}

async function ttsCall({ apiKey, model, voiceName, prompt }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      },
    },
  };
  for (let attempt = 1; attempt <= 4; attempt++) {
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
      const wait = attempt * 4000;
      console.warn(`  [재시도 ${attempt}/4] HTTP ${res.status}, ${wait / 1000}초 대기...`);
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    throw new Error(`Gemini TTS 오류 (${res.status}): ${await res.text()}`);
  }
  throw new Error('4회 재시도 후 실패했습니다.');
}

async function main() {
  await loadEnv();
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';
  if (!apiKey || apiKey === 'your_api_key_here') {
    console.error('오류: C:\\Users\\minji\\.booktovideo.env 에 GEMINI_API_KEY가 필요합니다.');
    process.exit(1);
  }

  const lines = await parseDialogueScript(SCRIPT_PATH);
  await fs.mkdir(TRACKS_DIR, { recursive: true });
  console.log(`「소나기」 드라마 대사 총 ${lines.length}줄 생성 시작...`);

  const pcmChunks = [];
  const pauseBuf = Buffer.alloc(Math.round(24000 * 0.45) * 2); // 0.45s natural pause
  const csvRows = ['\uFEFFclip,speaker,voiceName,filename,text'];

  for (let i = 0; i < lines.length; i++) {
    const { speaker, text } = lines[i];
    const cfg = VOICE_MAP[speaker];
    const clipNum = String(i + 1).padStart(3, '0');
    const fname = `${clipNum}_${speaker}.wav`;
    const fpath = path.join(TRACKS_DIR, fname);

    let pcm;
    try {
      const existing = await fs.readFile(fpath);
      pcm = existing.subarray(44); // skip WAV header
      console.log(`[${i + 1}/${lines.length}] 재사용: ${fname}`);
    } catch {
      console.log(`[${i + 1}/${lines.length}] 생성 중: ${fname} (${cfg.voice}) — ${text}`);
      pcm = await ttsCall({
        apiKey,
        model,
        voiceName: cfg.voice,
        prompt: `${cfg.style}\n${text}`,
      });
      await fs.writeFile(fpath, pcmToWav(pcm, 24000, 1, 16));
      await new Promise((r) => setTimeout(r, 1500));
    }

    pcmChunks.push(pcm, pauseBuf);
    csvRows.push(`${clipNum},${speaker},${cfg.voice},${fname},"${text.replace(/"/g, '""')}"`);
  }

  await fs.writeFile(path.join(TRACKS_DIR, 'TRACK_LIST.csv'), csvRows.join('\n'), 'utf8');
  const merged = pcmToWav(Buffer.concat(pcmChunks), 24000, 1, 16);
  await fs.writeFile(MERGED_WAV, merged);
  console.log(`\n전체 드라마 오디오 병합 완료: ${MERGED_WAV} (${(merged.length / 1024 / 1024).toFixed(2)} MB)`);
}

main().catch((err) => {
  console.error('오류:', err.message);
  process.exit(1);
});
