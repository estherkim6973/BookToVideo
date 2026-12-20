import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SCRIPT_PATH = path.join(ROOT, '03_scripts', 'heungbu_full_script.md');
const OUT_DIR = path.join(ROOT, '06_voice_and_bgm', 'heungbu_tracks');

const VOICE_MAP = {
  '내레이션': {
    voiceName: 'Puck',
    style: '밝고 경쾌하며 재미있는 전래동화 이야기꾼 톤으로, 리듬감 있고 사람처럼 자연스럽게 읽어 주세요.',
  },
  '흥부': {
    voiceName: 'Orus',
    style: '순박하고 정겨우며 진심이 담긴 따뜻한 남성 목소리로 연기해 주세요.',
  },
  '놀부': {
    voiceName: 'Fenrir',
    style: '거만하고 욕심 많지만 어딘가 허당기가 느껴지는 코믹한 악역 남성 톤으로 연기해 주세요.',
  },
  '놀부 아내': {
    voiceName: 'Kore',
    style: '매섭고 얄미우며 톡 쏘는 여성 목소리로 생동감 있게 연기해 주세요.',
  },
  '제비': {
    voiceName: 'Leda',
    style: '맑고 귀엽고 깜찍한 아기 새 같은 밝은 톤으로 연기해 주세요.',
  },
  '도깨비들': {
    voiceName: 'Charon',
    style: '익살스럽고 우당탕탕 장난기 넘치는 굵은 도깨비 목소리로 외쳐 주세요.',
  },
};

const SKIP_TAGS = /^(BGM|SFX|화면|카메라|이미지|분위기|여백|CUT|컷)/i;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function loadEnv() {
  const candidates = [
    path.join(process.env.USERPROFILE || os.homedir(), '.booktovideo.env'),
    path.join(ROOT, '.env'),
  ];
  for (const envPath of candidates) {
    try {
      const raw = await fs.readFile(envPath, 'utf8');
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
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitDepth, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuf.length, 40);
  return Buffer.concat([header, pcmBuf]);
}

function cleanSpokenText(raw) {
  return raw
    .replace(/\*\([^)]*\)\*\s*/g, '') // *(stage direction)*
    .replace(/\([^)]*정적[^)]*\)/g, ' ') // (짧은 정적)
    .replace(/\*\*/g, '') // bold markers
    .replace(/^[""'"\s]+|[""'"\s]+$/g, '') // outer quotes
    .replace(/\s+/g, ' ')
    .trim();
}

function parseScriptLines(raw) {
  const entries = [];
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    if (
      t.startsWith('#') ||
      t.startsWith('---') ||
      t.startsWith('>') ||
      t.startsWith('|') ||
      t.startsWith('```')
    ) {
      continue;
    }

    // Match: - **[내레이션]** text   OR   **[흥부]** text   OR   [제비] text
    const m =
      t.match(/^(?:[-*]\s*)?\*\*\[([^\]]+)\]\*\*\s*(.+)$/) ||
      t.match(/^(?:[-*]\s*)?\[([^\]]+)\]\s*(.+)$/);
    if (!m) continue;

    const speaker = m[1].trim();
    if (SKIP_TAGS.test(speaker)) continue;

    const spoken = cleanSpokenText(m[2]);
    if (!spoken) continue;

    const profile = VOICE_MAP[speaker] || VOICE_MAP['내레이션'];
    entries.push({
      speaker,
      voiceName: profile.voiceName,
      style: profile.style,
      line: spoken,
    });
  }
  return entries;
}

function csvEscape(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function generateClipWithRetry({ text, style, voiceName, apiKey, model, maxRetries = 4 }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const body = {
    contents: [{ parts: [{ text: `${style}\n\n${text}` }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      },
    },
  };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (res.ok) {
      const json = await res.json();
      const inline = json.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (!inline?.data) {
        throw new Error('응답에 오디오 데이터가 없습니다.');
      }
      const pcm = Buffer.from(inline.data, 'base64');
      return pcmToWav(pcm, 24000, 1, 16);
    }

    const errText = await res.text();
    const isRetryable = res.status === 429 || res.status >= 500;
    if (isRetryable && attempt < maxRetries) {
      const waitMs = Math.min(30000, 3000 * 2 ** attempt);
      console.warn(`  [재시도 ${attempt + 1}/${maxRetries}] HTTP ${res.status} — ${waitMs / 1000}초 대기 후 재시도...`);
      await sleep(waitMs);
      continue;
    }

    throw new Error(`Gemini TTS 오류 (${res.status}): ${errText}`);
  }
}

async function main() {
  await loadEnv();
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';

  if (!apiKey || apiKey === 'your_api_key_here') {
    console.error('오류: C:\\Users\\minji\\.booktovideo.env 또는 .env 파일에 GEMINI_API_KEY를 설정해 주세요.');
    process.exit(1);
  }

  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const limitArg = args.find((a) => !a.startsWith('--'));
  const limit = limitArg && limitArg !== 'all' ? Number.parseInt(limitArg, 10) : Infinity;

  const rawMd = await fs.readFile(SCRIPT_PATH, 'utf8');
  const allEntries = parseScriptLines(rawMd);
  if (allEntries.length === 0) {
    throw new Error(`대본에서 발화 라인을 추출하지 못했습니다: ${SCRIPT_PATH}`);
  }

  const targets = Number.isFinite(limit) && limit > 0 ? allEntries.slice(0, limit) : allEntries;
  await fs.mkdir(OUT_DIR, { recursive: true });

  console.log(`총 ${allEntries.length}줄 중 ${targets.length}줄 멀티보이스 생성 시작 → ${OUT_DIR}`);

  const manifestRows = ['clip,speaker,voiceName,filename,line'];
  let generatedCount = 0;
  let skippedCount = 0;

  for (let i = 0; i < targets.length; i++) {
    const entry = targets[i];
    const clipNum = String(i + 1).padStart(3, '0');
    const safeSpeaker = entry.speaker.replace(/[\\/:*?"<>|]/g, '_');
    const filename = `${clipNum}_${safeSpeaker}.wav`;
    const outPath = path.join(OUT_DIR, filename);

    manifestRows.push(
      [clipNum, entry.speaker, entry.voiceName, filename, entry.line].map(csvEscape).join(',')
    );

    if (!force) {
      try {
        const stat = await fs.stat(outPath);
        if (stat.size > 44) {
          console.log(`[${clipNum}/${targets.length}] 건너뜀(기존 파일): ${filename}`);
          skippedCount++;
          continue;
        }
      } catch {}
    }

    console.log(`[${clipNum}/${targets.length}] 생성 중: ${entry.speaker} (${entry.voiceName}) — "${entry.line.slice(0, 32)}${entry.line.length > 32 ? '…' : ''}"`);
    const wav = await generateClipWithRetry({
      text: entry.line,
      style: entry.style,
      voiceName: entry.voiceName,
      apiKey,
      model,
    });
    await fs.writeFile(outPath, wav);
    console.log(`  완료: ${filename} (${(wav.length / 1024).toFixed(1)} KB)`);
    generatedCount++;

    if (i < targets.length - 1) {
      await sleep(1500);
    }
  }

  const csvPath = path.join(OUT_DIR, 'TRACK_LIST.csv');
  // UTF-8 with BOM for clean Korean display in Windows Excel
  await fs.writeFile(csvPath, '\uFEFF' + manifestRows.join('\r\n') + '\r\n', 'utf8');

  console.log(`\n마무리 완료! 신규 생성 ${generatedCount}개, 건너뜀 ${skippedCount}개`);
  console.log(`트랙 목록: ${csvPath}`);
}

main().catch((err) => {
  console.error('실행 오류:', err.message);
  process.exit(1);
});
