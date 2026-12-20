import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, '06_voice_and_bgm');

async function loadEnv() {
  const candidates = [
    path.join(process.env.USERPROFILE || 'C:\\Users\\minji', '.booktovideo.env'),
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
  const wav = pcmToWav(pcm, 24000, 1, 16);
  await fs.mkdir(OUT_DIR, { recursive: true });
  const outPath = path.join(OUT_DIR, outName);
  await fs.writeFile(outPath, wav);
  console.log(`생성 완료: ${outPath} (${(wav.length / 1024 / 1024).toFixed(2)} MB)`);
}

async function extractNarrationFromMarkdown(mdPath) {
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

async function main() {
  await loadEnv();
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';
  const target = process.argv[2] || 'sonagi';

  if (!apiKey || apiKey === 'your_api_key_here') {
    console.error('오류: C:\\Users\\minji\\.booktovideo.env 또는 .env 파일에 GEMINI_API_KEY를 먼저 설정해 주세요.');
    process.exit(1);
  }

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
  } else if (target === 'heungbu_full') {
    const text = await extractNarrationFromMarkdown(path.join(ROOT, '03_scripts', 'heungbu_full_script.md'));
    console.log(`흥부전 풀 대본 추출: ${text.length}자`);
    await generateGeminiTts({
      apiKey,
      model,
      voiceName: 'Puck',
      outName: 'heungbu_full_gemini_tts.wav',
      text:
        '밝고 경쾌하며 재미있는 전래동화 이야기꾼 톤으로, 리듬감 있고 사람처럼 생동감 있게 읽어 주세요.\n\n' +
        text,
    });
  } else if (target === 'sonagi') {
    await generateGeminiTts({
      apiKey,
      model,
      voiceName: 'Aoede', // 따뜻하고 차분한 여성 내레이션 톤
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
      voiceName: 'Puck', // 밝고 경쾌한 스토리텔러 톤
      outName: 'heungbu_gemini_tts.wav',
      text:
        '밝고 경쾌하며 재미있는 전래동화 이야기꾼 톤으로, 리듬감 있게 읽어 주세요.\n\n' +
        '옛날 어느 마을에 마음씨 고약한 형 놀부와, 가난하지만 착한 동생 흥부가 살았습니다. 흥부가 굶주린 식구들을 위해 쌀을 빌리러 갔다가, 형수에게 밥주걱으로 뺨을 맞고 쫓겨났죠! ' +
        '어느 봄날, 흥부네 처마 밑에서 아기 제비가 다리가 부러져 떨어졌습니다. 흥부가 정성껏 다리를 싸매 주자, 다음 해 봄 제비는 고마움의 표시로 박씨 하나를 물어다 주었습니다. ' +
        '흥부가 신나게 박을 타자, 세상에! 쌀과 황금, 비단이 폭포처럼 쏟아져 나왔습니다! ' +
        '욕심쟁이 놀부는 일부러 제비 다리를 부러뜨려 박씨를 얻었지만, 박 속에선 도깨비들이 우르르 튀어나와 집안을 쑥대밭으로 만들어 버렸죠. ' +
        '결국 잘못을 빈 놀부를 흥부가 따뜻하게 안아 주며, 착하게 살면 복이 온다는 기분 좋은 이야기가 마무리됩니다.',
    });
  } else {
    console.log('사용법: node scripts/generate_tts_gemini.mjs [sonagi|heungbu]');
  }
}

main().catch((err) => {
  console.error('실행 오류:', err.message);
  process.exit(1);
});
