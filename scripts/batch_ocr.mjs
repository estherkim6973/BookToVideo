import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const INPUT_DIR = path.join(ROOT, '01_raw_photos');
const OCR_DIR = path.join(ROOT, '02_ocr_text');
const PAGES_DIR = path.join(OCR_DIR, 'pages');
const MERGED_FILE = path.join(OCR_DIR, 'full_book.txt');

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic']);

async function loadEnv() {
  const envPath = path.join(ROOT, '.env');
  try {
    const raw = await fs.readFile(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (!(key in process.env)) process.env[key] = val;
    }
  } catch {
    // .env is optional if env vars are already set
  }
}

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.heic') return 'image/heic';
  return 'image/jpeg';
}

async function ocrSingleImage(filePath, apiKey, model) {
  const bytes = await fs.readFile(filePath);
  const base64 = bytes.toString('base64');
  const mimeType = getMimeType(filePath);

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const body = {
    contents: [
      {
        parts: [
          {
            text:
              '이 책 페이지 사진의 모든 본문 텍스트를 정확하게 추출해 주세요. ' +
              '양면(두 쪽)이 함께 찍혀 있다면 왼쪽 페이지부터 오른쪽 페이지 순서대로 읽어 주세요. ' +
              '페이지 번호나 머리말/꼬리말은 제외하고, 문단 구분을 유지한 순수 텍스트만 출력해 주세요.',
          },
          {
            inline_data: {
              mime_type: mimeType,
              data: base64,
            },
          },
        ],
      },
    ],
  };

  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (res.ok) {
      const json = await res.json();
      const text =
        json.candidates?.[0]?.content?.parts
          ?.map((p) => p.text || '')
          .join('')
          .trim() || '';
      return text;
    }

    const errText = await res.text();
    if (res.status === 429 || res.status >= 500) {
      const waitMs = attempt * 3000;
      console.warn(`  [재시도 ${attempt}/3] HTTP ${res.status}, ${waitMs / 1000}초 대기...`);
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }
    throw new Error(`Gemini API 오류 (${res.status}): ${errText}`);
  }
  throw new Error('3회 재시도 후에도 OCR에 실패했습니다.');
}

async function main() {
  await loadEnv();
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

  if (!apiKey || apiKey === 'your_api_key_here') {
    console.error('오류: .env 파일에 유효한 GEMINI_API_KEY를 설정해 주세요.');
    process.exit(1);
  }

  await fs.mkdir(PAGES_DIR, { recursive: true });

  const entries = await fs.readdir(INPUT_DIR);
  const images = entries
    .filter((f) => IMAGE_EXTS.has(path.extname(f).toLowerCase()))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  if (images.length === 0) {
    console.log('01_raw_photos 폴더에 이미지가 없습니다. 책 사진을 먼저 넣어 주세요.');
    return;
  }

  console.log(`총 ${images.length}장의 사진을 발견했습니다. (모델: ${model})`);

  const mergedParts = [];

  for (let i = 0; i < images.length; i++) {
    const fileName = images[i];
    const baseName = path.parse(fileName).name;
    const outPath = path.join(PAGES_DIR, `${String(i + 1).padStart(3, '0')}_${baseName}.txt`);

    let text;
    try {
      text = await fs.readFile(outPath, 'utf8');
      console.log(`[${i + 1}/${images.length}] 건너뜀 (이미 완료): ${fileName}`);
    } catch {
      console.log(`[${i + 1}/${images.length}] OCR 진행 중: ${fileName}`);
      text = await ocrSingleImage(path.join(INPUT_DIR, fileName), apiKey, model);
      await fs.writeFile(outPath, text, 'utf8');
      // 짧은 지연으로 속도 제한 방지
      await new Promise((r) => setTimeout(r, 800));
    }

    mergedParts.push(`=== [${i + 1}] ${fileName} ===\n${text}`);
  }

  await fs.writeFile(MERGED_FILE, mergedParts.join('\n\n'), 'utf8');
  console.log(`\n완료! 전체 합본이 저장되었습니다: ${MERGED_FILE}`);
}

main().catch((err) => {
  console.error('실행 중 오류:', err.message);
  process.exit(1);
});
