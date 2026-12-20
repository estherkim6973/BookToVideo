import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { loadBookToVideoEnv, getBook } from './book_registry.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, '06_voice_and_bgm');

export const GEMINI_VOICE_PRESETS = [
  {
    id: 'Aoede',
    name: '아오이데 (Aoede)',
    label: '따뜻한 심야 에세이 여성',
    gender: '여성',
    desc: '포근하고 여백 있는 라디오 낭독 톤 · 「소나기」 추천',
    stylePrompt:
      '따뜻하고 잔잔하며 사람처럼 자연스러운 호흡과 여운이 있는 심야 라디오 에세이 여성 목소리로 읽어 주세요.',
  },
  {
    id: 'Leda',
    name: '레다 (Leda)',
    label: '맑고 청아한 동화 소녀',
    gender: '여성',
    desc: '투명하고 부드럽게 스며드는 청아한 목소리 · 감성 동화 추천',
    stylePrompt:
      '맑고 청아하며 사랑스럽고 부드러운 동화 낭독 여성 목소리로 자연스럽게 읽어 주세요.',
  },
  {
    id: 'Sulafat',
    name: '술라팟 (Sulafat)',
    label: '부드러운 힐링 북토크',
    gender: '여성',
    desc: '나긋나긋하고 다정한 위로를 건네는 힐링 오디오북 톤',
    stylePrompt:
      '나긋나긋하고 다정하며 마음이 편안해지는 힐링 오디오북 여성 목소리로 천천히 읽어 주세요.',
  },
  {
    id: 'Despina',
    name: '데스피나 (Despina)',
    label: '우아한 오디오북 내레이터',
    gender: '여성',
    desc: '발음이 매끄럽고 세련된 감성 스토리텔링 톤',
    stylePrompt:
      '매끄럽고 세련되며 발음이 또렷한 프리미엄 오디오북 여성 내레이터 톤으로 읽어 주세요.',
  },
  {
    id: 'Kore',
    name: '코레 (Kore)',
    label: '또렷한 아나운서 해설',
    gender: '여성',
    desc: '명쾌하고 신뢰감 있는 북리뷰·인문학 해설 톤',
    stylePrompt:
      '또렷하고 단정하며 신뢰감 있는 아나운서 북리뷰 톤으로 자연스럽게 읽어 주세요.',
  },
  {
    id: 'Puck',
    name: '퍽 (Puck)',
    label: '경쾌한 전래 이야기꾼',
    gender: '중성/남성',
    desc: '리듬감 있고 생동감 넘치는 스토리텔러 · 「흥부전」 추천',
    stylePrompt:
      '밝고 경쾌하며 재미있는 전래동화 이야기꾼 톤으로, 리듬감 있고 사람처럼 생동감 있게 읽어 주세요.',
  },
  {
    id: 'Orus',
    name: '오루스 (Orus)',
    label: '담백하고 정겨운 남성',
    gender: '남성',
    desc: '순박하고 진심 어린 따뜻한 남성 내레이션 톤',
    stylePrompt:
      '담백하고 정겨우며 진심이 느껴지는 따뜻한 남성 내레이터 목소리로 자연스럽게 읽어 주세요.',
  },
];

export const VALID_GEMINI_VOICES = new Set([
  ...GEMINI_VOICE_PRESETS.map((v) => v.id),
  'Fenrir',
  'Charon',
  'Zephyr',
  'Vindemiatrix',
  'Callirrhoe',
  'Autonoe',
]);

async function loadEnv() {
  const loaded = await loadBookToVideoEnv(ROOT);
  for (const [k, v] of Object.entries(loaded)) {
    if (!(k in process.env)) process.env[k] = v;
  }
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

export async function synthesizeGeminiTts({
  text,
  voiceName = 'Aoede',
  stylePrompt = '',
  apiKey,
  model = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts',
}) {
  if (!apiKey || apiKey === 'your_api_key_here') {
    throw new Error('GEMINI_API_KEY가 설정되어 있지 않습니다.');
  }
  const safeVoice = VALID_GEMINI_VOICES.has(voiceName) ? voiceName : 'Aoede';
  const preset = GEMINI_VOICE_PRESETS.find((v) => v.id === safeVoice);
  const promptPrefix = stylePrompt || preset?.stylePrompt || '';
  const combinedText = promptPrefix ? `${promptPrefix}\n\n${text}` : text;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const body = {
    contents: [{ parts: [{ text: combinedText }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: safeVoice },
        },
      },
    },
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    throw new Error(`Gemini TTS 오류 (${res.status}): ${await res.text()}`);
  }

  const json = await res.json();
  const inline = json.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  if (!inline?.data) {
    throw new Error('응답에 오디오 데이터가 없습니다.');
  }

  const pcm = Buffer.from(inline.data, 'base64');
  return pcmToWav(pcm, 24000, 1, 16);
}

async function generateGeminiTts({ text, stylePrompt = '', voiceName, outName, apiKey, model }) {
  const wav = await synthesizeGeminiTts({ text, stylePrompt, voiceName, apiKey, model });
  await fs.mkdir(OUT_DIR, { recursive: true });
  const outPath = path.join(OUT_DIR, outName);
  await fs.writeFile(outPath, wav);
  console.log(`생성 완료: ${outPath} (${(wav.length / 1024 / 1024).toFixed(2)} MB, voice=${voiceName})`);
}

export async function extractNarrationFromMarkdown(mdPath) {
  const raw = await fs.readFile(mdPath, 'utf8');
  const lines = raw.split(/\r?\n/);
  const spoken = [];
  let inBlock = false;

  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    // Skip markdown headings, rules, blockquotes, tables, metadata, stage directions
    if (
      t.startsWith('#') ||
      t.startsWith('---') ||
      t.startsWith('>') ||
      t.startsWith('|') ||
      t.startsWith('```') ||
      t.startsWith('*(') ||
      t.startsWith('- **')
    ) {
      inBlock = false;
      continue;
    }

    // 1) Block-style speaker tag on its own line (e.g. **[내레이션]**)
    const blockTag = t.match(/^(?:[-*]\s*)?\*\*\[([^\]]+)\]\*\*\s*$/) || t.match(/^\[([^\]]+)\]\s*$/);
    if (blockTag) {
      const tag = blockTag[1].trim();
      inBlock = !/^(BGM|SFX|화면|카메라|이미지|분위기|여백|CUT|컷)/i.test(tag);
      continue;
    }

    // 2) Same-line speaker tag with text (e.g. **[내레이션]** ..., [흥부] "...")
    const m = t.match(/^(?:[-*]\s*)?\*\*\[([^\]]+)\]\*\*\s*(.+)$/) || t.match(/^\[([^\]]+)\]\s*(.+)$/);
    if (m) {
      const tag = m[1].trim();
      inBlock = false;
      if (/^(BGM|SFX|화면|카메라|이미지|분위기|여백|CUT|컷)/i.test(tag)) continue;
      const content = m[2].trim().replace(/^[""]|[""]$/g, '').replace(/\*\*/g, '');
      if (content) spoken.push(content);
      continue;
    }

    // 3) Continuation paragraph inside a block-style speaker section
    if (inBlock) {
      const content = t.replace(/^[""]|[""]$/g, '').replace(/\*\*/g, '').trim();
      if (content) spoken.push(content);
    }
  }
  return spoken.join(' ');
}

function parseCliArgs(argv) {
  let target = 'sonagi';
  let voiceOverride = '';
  let styleOverride = '';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--voice' && argv[i + 1]) {
      voiceOverride = argv[++i];
    } else if (arg === '--style' && argv[i + 1]) {
      styleOverride = argv[++i];
    } else if (!arg.startsWith('--') && target === 'sonagi' && i === 0) {
      target = arg;
    } else if (!arg.startsWith('--') && !argv[i - 1]?.startsWith('--')) {
      target = arg;
    }
  }
  return { target, voiceOverride, styleOverride };
}

async function main() {
  await loadEnv();
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';
  const { target, voiceOverride, styleOverride } = parseCliArgs(process.argv.slice(2));

  if (!apiKey || apiKey === 'your_api_key_here') {
    const envHint = path.join(os.homedir(), '.booktovideo.env');
    console.error(`오류: ${envHint} 또는 .env 파일에 GEMINI_API_KEY를 먼저 설정해 주세요.`);
    process.exit(1);
  }

  if (target === 'sonagi_full') {
    const text = await extractNarrationFromMarkdown(path.join(ROOT, '03_scripts', 'sonagi_full_script.md'));
    console.log(`소나기 풀 대본 추출: ${text.length}자`);
    await generateGeminiTts({
      apiKey,
      model,
      voiceName: voiceOverride || 'Aoede',
      outName: 'sonagi_full_gemini_tts.wav',
      stylePrompt:
        styleOverride ||
        '따뜻하고 잔잔하며 사람처럼 자연스러운 호흡과 여운이 있는 에세이 톤으로 읽어 주세요. 과장하지 말고 조용히 이야기를 건네듯이 말해 주세요.',
      text,
    });
  } else if (target === 'heungbu_full') {
    const text = await extractNarrationFromMarkdown(path.join(ROOT, '03_scripts', 'heungbu_full_script.md'));
    console.log(`흥부전 풀 대본 추출: ${text.length}자`);
    await generateGeminiTts({
      apiKey,
      model,
      voiceName: voiceOverride || 'Puck',
      outName: 'heungbu_full_gemini_tts.wav',
      stylePrompt:
        styleOverride ||
        '밝고 경쾌하며 재미있는 전래동화 이야기꾼 톤으로, 리듬감 있고 사람처럼 생동감 있게 읽어 주세요.',
      text,
    });
  } else if (target === 'sonagi') {
    await generateGeminiTts({
      apiKey,
      model,
      voiceName: voiceOverride || 'Aoede', // 따뜻하고 차분한 여성 내레이션 톤
      outName: 'sonagi_gemini_tts.wav',
      stylePrompt: styleOverride || '따뜻하고 잔잔한, 여운이 남는 에세이 톤으로 자연스럽게 읽어 주세요.',
      text:
        '어느 맑은 가을날, 시골 마을의 개울가 징검다리. 소년은 며칠째 그곳에 앉아 물장난하는 한 소녀를 몰래 지켜보고 있었습니다. 서울에서 전학 온 소녀였죠. ' +
        '말 한마디 건네지 못하던 소년이 쭈뼛거리고 있을 때, 소녀가 먼저 조약돌을 집어 던지며 장난스레 외쳤습니다. "이 바보!" ' +
        '어느새 가까워진 두 아이는 함께 산을 오르며 도라지꽃과 마타리꽃을 꺾었습니다. 하지만 갑자기 쏟아진 소나기 속에서, 두 사람은 수숫단 아래 몸을 숨기며 말없이 서로의 온기를 나누었습니다. ' +
        '그날의 소나기처럼 짧고도 선명했던 만남. 황순원의 소나기는 누구나 마음속에 하나쯤 간직한 가장 순수했던 기억을 깨워 줍니다.',
    });
  } else if (target === 'heungbu') {
    await generateGeminiTts({
      apiKey,
      model,
      voiceName: voiceOverride || 'Puck', // 밝고 경쾌한 스토리텔러 톤
      outName: 'heungbu_gemini_tts.wav',
      stylePrompt: styleOverride || '밝고 경쾌하며 재미있는 전래동화 이야기꾼 톤으로, 리듬감 있게 읽어 주세요.',
      text:
        '옛날 어느 마을에 마음씨 고약한 형 놀부와, 가난하지만 착한 동생 흥부가 살았습니다. 흥부가 굶주린 식구들을 위해 쌀을 빌리러 갔다가, 형수에게 밥주걱으로 뺨을 맞고 쫓겨났죠! ' +
        '어느 봄날, 흥부네 처마 밑에서 아기 제비가 다리가 부러져 떨어졌습니다. 흥부가 정성껏 다리를 싸매 주자, 다음 해 봄 제비는 고마움의 표시로 박씨 하나를 물어다 주었습니다. ' +
        '흥부가 신나게 박을 타자, 세상에! 쌀과 황금, 비단이 폭포처럼 쏟아져 나왔습니다! ' +
        '욕심쟁이 놀부는 일부러 제비 다리를 부러뜨려 박씨를 얻었지만, 박 속에선 도깨비들이 우르르 튀어나와 집안을 쑥대밭으로 만들어 버렸죠. ' +
        '결국 잘못을 빈 놀부를 흥부가 따뜻하게 안아 주며, 착하게 살면 복이 온다는 기분 좋은 이야기가 마무리됩니다.',
    });
  } else {
    const book = await getBook(target, ROOT);
    if (book && book.scriptFile) {
      const text = await extractNarrationFromMarkdown(book.scriptFile);
      const outName = path.basename(book.audioPath || `${book.id}_gemini_tts.wav`);
      console.log(`${book.title} 대본 추출: ${text.length}자`);
      await generateGeminiTts({
        apiKey,
        model,
        voiceName: voiceOverride || 'Aoede',
        outName,
        stylePrompt: styleOverride || GEMINI_VOICE_PRESETS[0].stylePrompt,
        text,
      });
    } else {
      console.log(
        '사용법: node scripts/generate_tts_gemini.mjs [sonagi|sonagi_full|heungbu|heungbu_full|<bookId>] [--voice Aoede|Leda|Sulafat|Despina|Kore|Puck|Orus]'
      );
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('실행 오류:', err.message);
    process.exit(1);
  });
}
