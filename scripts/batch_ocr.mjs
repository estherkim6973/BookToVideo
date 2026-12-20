import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic']);

export async function loadEnv(opts = {}) {
  const rootDir = opts.rootDir || ROOT;
  const targetEnv = opts.env || process.env;
  const homeDir = opts.homeDir || targetEnv.USERPROFILE || os.homedir();
  const candidates = [
    path.join(homeDir, '.booktovideo.env'),
    path.join(rootDir, '.env'),
  ];

  for (const envPath of candidates) {
    try {
      const raw = await fs.readFile(envPath, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq === -1) continue;
        const key = trimmed.slice(0, eq).trim();
        const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        if (!(key in targetEnv)) targetEnv[key] = val;
      }
    } catch {
      // .booktovideo.env / .env are optional if env vars are already set
    }
  }
}

export function parseArgs(argv, env = process.env, rootDir = ROOT) {
  let input = null;
  let out = null;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      help = true;
    } else if (token === '--input' || token === '-i') {
      input = argv[++i] || null;
    } else if (token.startsWith('--input=')) {
      input = token.slice('--input='.length);
    } else if (token === '--out' || token === '-o') {
      out = argv[++i] || null;
    } else if (token.startsWith('--out=')) {
      out = token.slice('--out='.length);
    }
  }

  const defaultInput = env.BOOKTOVIDEO_RAW_DIR
    ? path.resolve(env.BOOKTOVIDEO_RAW_DIR)
    : path.join(rootDir, '01_raw_photos');
  const defaultOut = path.join(rootDir, '02_ocr_text');

  const inputDir = input ? path.resolve(input) : defaultInput;
  const outDir = out ? path.resolve(out) : defaultOut;

  return {
    help,
    inputDir,
    outDir,
    pagesDir: path.join(outDir, 'pages'),
    mergedFile: path.join(outDir, 'full_book.txt'),
  };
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
  const cfg = parseArgs(process.argv.slice(2));

  if (cfg.help) {
    console.log('사용법: node scripts/batch_ocr.mjs [--input <이미지 폴더>] [--out <OCR 출력 폴더>]');
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

  if (!apiKey || apiKey === 'your_api_key_here') {
    console.error('오류: ~/.booktovideo.env 또는 .env 파일에 유효한 GEMINI_API_KEY를 설정해 주세요.');
    process.exit(1);
  }

  let entries;
  try {
    entries = await fs.readdir(cfg.inputDir);
  } catch {
    console.error(`오류: 입력 폴더를 찾을 수 없습니다: ${cfg.inputDir}`);
    process.exit(1);
  }

  const images = entries
    .filter((f) => IMAGE_EXTS.has(path.extname(f).toLowerCase()))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  if (images.length === 0) {
    console.log(`${cfg.inputDir} 폴더에 이미지가 없습니다. 책 사진을 먼저 넣어 주세요.`);
    return;
  }

  await fs.mkdir(cfg.pagesDir, { recursive: true });

  console.log(`총 ${images.length}장의 사진을 발견했습니다. (입력: ${cfg.inputDir}, 출력: ${cfg.outDir}, 모델: ${model})`);

  const mergedParts = [];

  for (let i = 0; i < images.length; i++) {
    const fileName = images[i];
    const baseName = path.parse(fileName).name;
    const outPath = path.join(cfg.pagesDir, `${String(i + 1).padStart(3, '0')}_${baseName}.txt`);

    let text;
    try {
      text = await fs.readFile(outPath, 'utf8');
      console.log(`[${i + 1}/${images.length}] 건너뜀 (이미 완료): ${fileName}`);
    } catch {
      console.log(`[${i + 1}/${images.length}] OCR 진행 중: ${fileName}`);
      text = await ocrSingleImage(path.join(cfg.inputDir, fileName), apiKey, model);
      await fs.writeFile(outPath, text, 'utf8');
      // 짧은 지연으로 속도 제한 방지
      await new Promise((r) => setTimeout(r, 800));
    }

    mergedParts.push(`=== [${i + 1}] ${fileName} ===\n${text}`);
  }

  await fs.writeFile(cfg.mergedFile, mergedParts.join('\n\n'), 'utf8');
  console.log(`\n완료! 전체 합본이 저장되었습니다: ${cfg.mergedFile}`);
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return fsSync.realpathSync(process.argv[1]) === fsSync.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
})();

if (isMain) {
  main().catch((err) => {
    console.error('실행 중 오류:', err.message);
    process.exit(1);
  });
}
