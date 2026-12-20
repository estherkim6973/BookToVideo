import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT, pcmToWav } from './lib/media.mjs';
import { requireEnv } from './lib/env.mjs';

const OUT_DIR = path.join(ROOT, '06_voice_and_bgm');
const SKIP_TAGS = /^(BGM|SFX|화면|카메라|이미지|분위기|여백|CUT|컷)/i;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getRetryDelayMs(res, attempt) {
  const retryAfter = res.headers.get('retry-after');
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs > 0) return Math.min(60_000, secs * 1000 + 500);
  }
  return Math.min(32_000, 3000 * Math.pow(2, attempt - 1)) + Math.floor(Math.random() * 1500);
}

async function generateGeminiTts({ text, voiceName, outName, apiKey, model }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const body = {
    contents: [{ parts: [{ text }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      },
    },
  };

  for (let attempt = 1; attempt <= 5; attempt++) {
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
      const wav = pcmToWav(pcm, 24000, 1, 16);
      await fs.mkdir(OUT_DIR, { recursive: true });
      const outPath = path.join(OUT_DIR, outName);
      await fs.writeFile(outPath, wav);
      console.log(`생성 완료: ${outPath} (${(wav.length / 1024 / 1024).toFixed(2)} MB)`);
      return outPath;
    }

    if (res.status === 429 || res.status >= 500) {
      const waitMs = getRetryDelayMs(res, attempt);
      console.warn(`  [재시도 ${attempt}/5] HTTP ${res.status}, ${(waitMs / 1000).toFixed(1)}초 대기...`);
      await sleep(waitMs);
      continue;
    }

    throw new Error(`Gemini TTS 오류 (${res.status}): ${await res.text()}`);
  }
  throw new Error('5회 재시도 후에도 실패했습니다.');
}

function cleanSpoken(text) {
  return String(text || '')
    .replace(/\*\([^)]*\)\*\s*/g, '')
    .replace(/\([^)]*정적[^)]*\)/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/^[""'"\s]+|[""'"\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function extractNarrationFromMarkdown(mdPath) {
  const raw = await fs.readFile(mdPath, 'utf8');
  const lines = raw.split(/\r?\n/);
  const spoken = [];
  let activeSpeaker = null;

  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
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

    const blockMatch = t.match(/^\*\*\[([^\]]+)\]\*\*$/);
    if (blockMatch) {
      const tag = blockMatch[1].trim();
      activeSpeaker = SKIP_TAGS.test(tag) ? null : tag;
      continue;
    }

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
      const content = cleanSpoken(inlineMatch[2]);
      if (content) spoken.push(content);
      continue;
    }

    if (activeSpeaker) {
      const content = cleanSpoken(t);
      if (content) spoken.push(content);
    }
  }
  return spoken.join(' ');
}

async function main() {
  const apiKey = await requireEnv('GEMINI_API_KEY');
  const model = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';
  const target = process.argv[2] || 'sonagi';

  if (target === 'sonagi_full') {
    const text = await extractNarrationFromMarkdown(path.join(ROOT, '03_scripts', 'sonagi_full_script.md'));
    console.log(`소나기 풀 대본 추출: ${text.length}자`);
    await generateGeminiTts({
      apiKey,
      model,
      voiceName: 'Aoede',
      outName: 'sonagi_full_gemini_tts.wav',
      text:
        '따뜻하고 잔잔하며 사람처럼 자연스러운 호흡과 여운이 있는 에세이 톤으로 읽어 주세요. 과장하지 말고 조용히 이야기를 건네듯이 말해 주세요.\n\n' +
        text,
    });
  } else if (target === 'heungbu_full' || target === 'heungbu_yadam') {
    const text = await extractNarrationFromMarkdown(path.join(ROOT, '03_scripts', 'heungbu_full_script.md'));
    console.log(`흥부전 풀 대본 추출: ${text.length}자`);
    await generateGeminiTts({
      apiKey,
      model,
      voiceName: 'Puck',
      outName: 'heungbu_full_gemini_tts.wav',
      text:
        '금이야담 스타일의 차분하면서도 재치 있고 생동감 넘치는 한국 전래동화 이야기꾼 톤으로 자연스럽게 읽어 주세요.\n\n' +
        text,
    });
  } else if (target === 'sonagi') {
    await generateGeminiTts({
      apiKey,
      model,
      voiceName: 'Aoede',
      outName: 'sonagi_gemini_tts.wav',
      text:
        '따뜻하고 잔잔한, 여운이 남는 에세이 톤으로 자연스럽게 읽어 주세요.\n\n' +
        '어느 맑은 가을날, 시골 마을의 개울가 징검다리. 소년은 며칠째 그곳에 앉아 물장난하는 한 소녀를 몰래 지켜보고 있었습니다. 서울에서 전학 온 소녀였죠. ' +
        '말 한마디 건네지 못하던 소년이 쭈뼛거리고 있을 때, 소녀가 먼저 조약돌을 집어 던지며 장난스레 외쳤습니다. "이 바보!" ' +
        '어느새 가까워진 두 아이는 함께 산을 오르며 도라지꽃과 마타리꽃을 꺾었습니다. 하지만 갑자기 쏟아진 소나기 속에서, 두 사람은 수숫단 아래 몸을 숨기며 말없이 서로의 온기를 나누었습니다. ' +
        '그날의 소나기처럼 짧고도 선명했던 만남. 황순원의 소나기는 누구나 마음속에 하나쯤 간직한 가장 순수했던 기억을 깨워 줍니다.',
    });
  } else if (target === 'heungbu') {
    await generateGeminiTts({
      apiKey,
      model,
      voiceName: 'Puck',
      outName: 'heungbu_gemini_tts.wav',
      text:
        '밝고 경쾌하며 재미있는 전래동화 이야기꾼 톤으로, 리듬감 있고 사람처럼 생동감 있게 읽어 주세요.\n\n' +
        '옛날 어느 마을에 마음씨 고약한 형 놀부와, 가난하지만 착한 동생 흥부가 살았습니다. 흥부가 굶주린 식구들을 위해 쌀을 빌리러 갔다가, 형수에게 밥주걱으로 뺨을 맞고 쫓겨났죠! ' +
        '어느 봄날, 흥부네 처마 밑에서 아기 제비가 다리가 부러져 떨어졌습니다. 흥부가 정성껏 다리를 싸매 주자, 다음 해 봄 제비는 고마움의 표시로 박씨 하나를 물어다 주었습니다. ' +
        '흥부가 신나게 박을 타자, 세상에! 쌀과 황금, 비단이 폭포처럼 쏟아져 나왔습니다! ' +
        '욕심쟁이 놀부는 일부러 제비 다리를 부러뜨려 박씨를 얻었지만, 박 속에선 도깨비들이 우르르 튀어나와 집안을 쑥대밭으로 만들어 버렸죠. ' +
        '결국 잘못을 빈 놀부를 흥부가 따뜻하게 안아 주며, 착하게 살면 복이 온다는 기분 좋은 이야기가 마무리됩니다.',
    });
  } else {
    console.log('사용법: node scripts/generate_tts_gemini.mjs [sonagi|heungbu|sonagi_full|heungbu_full]');
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(ROOT, 'scripts', 'generate_tts_gemini.mjs')) {
  main().catch((err) => {
    console.error('실행 오류:', err.message);
    process.exit(1);
  });
}
