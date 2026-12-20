#!/usr/bin/env node
/**
 * BookToVideo — Nano Banana Photorealistic Image-to-Photo Converter
 *
 * Converts book illustrations (watercolor / comic / sketch) into consistent
 * 35mm cinema photorealistic stills using Google Nano Banana:
 *   - Vertex AI (Google Cloud Ultra $100/mo credit): GOOGLE_CLOUD_PROJECT + gcloud token
 *   - Gemini API (Google AI Studio Ultra credit): GEMINI_API_KEY
 *
 * Usage:
 *   node scripts/stylize_photoreal_nanobanana.mjs --book sonagi --dry-run
 *   node scripts/stylize_photoreal_nanobanana.mjs --book sonagi --backend vertex --project gen-lang-client-0117686963
 *   node scripts/stylize_photoreal_nanobanana.mjs --book heungbu --style photoreal_35mm --model gemini-3.1-flash-image
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { ROOT, getBook, loadBookToVideoEnv } from './book_registry.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_NANO_BANANA_MODEL = 'gemini-3.1-flash-image';

export const STYLE_PROMPTS = {
  photoreal_35mm: {
    label: '35mm 실사 영화 스틸컷 (Nano Banana)',
    unitCostUsd: 0.045,
    basePrompt:
      'Convert the first image into an ultra-photorealistic 35mm cinema still shot on Kodak Vision3 film. ' +
      'Preserve the exact composition, camera angle, poses, and environment of the first image. ' +
      'Replace painterly brushwork with authentic photographic realism: natural skin texture, woven fabric details, ' +
      'realistic water reflections, natural foliage, shallow depth of field, organic film grain, and golden-hour cinematography. ' +
      'No text, no watermark, no illustration style.',
    consistencySuffix:
      ' Keep the exact same character faces, hairstyles, and clothing from the second reference photograph for visual continuity.',
  },
  vintage_film: {
    label: '시적인 아날로그 노을 필름',
    unitCostUsd: 0.045,
    basePrompt:
      'Convert the first image into a poetic 1960s analog film photograph with warm amber sunset lighting, ' +
      'soft halation, authentic Kodak Portra film grain, realistic textures, and nostalgic depth of field. ' +
      'Preserve the original composition and subject poses. No text, no watermark.',
    consistencySuffix:
      ' Maintain the exact same characters and outfits from the second reference photograph.',
  },
  korean_period_drama: {
    label: '한국 사극 영화 실사화 (흥부전 등)',
    unitCostUsd: 0.045,
    basePrompt:
      'Convert the first image into an ultra-photorealistic Korean historical cinema film still set in Joseon-era countryside. ' +
      'Preserve the exact composition and expressive storytelling moment while rendering authentic woven hemp and cotton hanbok textures, ' +
      'traditional Korean tiled and thatched architecture, natural sunlight, realistic facial expressions, and 35mm anamorphic lens depth. ' +
      'No text, no watermark, no cartoon outlines.',
    consistencySuffix:
      ' Keep the exact same character likeness and hanbok wardrobe from the second reference photograph.',
  },
};

export function parseArgs(argv) {
  const opts = {
    book: 'sonagi',
    style: 'photoreal_35mm',
    backend: 'auto', // auto | vertex | gemini
    model: '',
    project: '',
    location: 'global',
    inputDir: '',
    outDir: '',
    reference: '',
    maxImages: Infinity,
    budgetCapUsd: 1.0,
    dryRun: false,
    force: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--book' && argv[i + 1]) opts.book = argv[++i];
    else if (a === '--style' && argv[i + 1]) opts.style = argv[++i];
    else if (a === '--backend' && argv[i + 1]) opts.backend = argv[++i];
    else if (a === '--model' && argv[i + 1]) opts.model = argv[++i];
    else if (a === '--project' && argv[i + 1]) opts.project = argv[++i];
    else if (a === '--location' && argv[i + 1]) opts.location = argv[++i];
    else if (a === '--input' && argv[i + 1]) opts.inputDir = argv[++i];
    else if (a === '--out' && argv[i + 1]) opts.outDir = argv[++i];
    else if (a === '--reference' && argv[i + 1]) opts.reference = argv[++i];
    else if (a === '--max' && argv[i + 1]) opts.maxImages = Number.parseInt(argv[++i], 10);
    else if (a === '--budget-cap' && argv[i + 1]) opts.budgetCapUsd = Number.parseFloat(argv[++i]);
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--force') opts.force = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (!a.startsWith('--') && i === 0) opts.book = a;
  }
  return opts;
}

export function resolveBackendConfig({ backend = 'auto', project = '', location = 'global', model = '', env = {} }) {
  const effectiveProject = project || env.GOOGLE_CLOUD_PROJECT || env.GCLOUD_PROJECT || '';
  const effectiveKey = String(env.GEMINI_API_KEY || '').trim();
  const hasGeminiKey = Boolean(effectiveKey && effectiveKey !== 'your_api_key_here');
  const resolvedModel = model || env.GEMINI_IMAGE_MODEL || DEFAULT_NANO_BANANA_MODEL;
  const resolvedLocation = location || env.GOOGLE_CLOUD_LOCATION || 'global';

  let chosen = backend;
  if (chosen === 'auto') {
    chosen = effectiveProject ? 'vertex' : hasGeminiKey ? 'gemini' : 'vertex';
  }
  if (chosen !== 'vertex' && chosen !== 'gemini') {
    throw new Error(`지원하지 않는 backend입니다: ${chosen} (vertex 또는 gemini 사용)`);
  }

  const endpoint =
    chosen === 'vertex'
      ? resolvedLocation === 'global'
        ? `https://aiplatform.googleapis.com/v1/projects/${effectiveProject}/locations/global/publishers/google/models/${resolvedModel}:generateContent`
        : `https://${resolvedLocation}-aiplatform.googleapis.com/v1/projects/${effectiveProject}/locations/${resolvedLocation}/publishers/google/models/${resolvedModel}:generateContent`
      : `https://generativelanguage.googleapis.com/v1beta/models/${resolvedModel}:generateContent`;

  return {
    backend: chosen,
    project: effectiveProject,
    location: resolvedLocation,
    model: resolvedModel,
    hasGeminiKey,
    apiKey: hasGeminiKey ? effectiveKey : '',
    endpoint,
  };
}

function guessMime(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

export function buildNanoBananaPayload({ prompt, sourceBase64, sourceMime = 'image/jpeg', referenceBase64 = '', referenceMime = 'image/jpeg' }) {
  const parts = [
    { text: prompt },
    { inlineData: { mimeType: sourceMime, data: sourceBase64 } },
  ];
  if (referenceBase64) {
    parts.push({ inlineData: { mimeType: referenceMime, data: referenceBase64 } });
  }
  return {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseModalities: ['IMAGE', 'TEXT'],
    },
  };
}

async function getGcloudAccessToken() {
  if (process.env.CLOUDSDK_AUTH_ACCESS_TOKEN) {
    return process.env.CLOUDSDK_AUTH_ACCESS_TOKEN.trim();
  }
  const { stdout } = await execFileAsync('gcloud', ['auth', 'print-access-token', '--quiet']);
  const token = stdout.trim();
  if (!token) throw new Error('gcloud 액세스 토큰을 가져오지 못했습니다.');
  return token;
}

async function discoverSourceImages(bookCfg, explicitInputDir, rootDir) {
  const candidates = [];
  if (explicitInputDir) candidates.push(path.resolve(rootDir, explicitInputDir));
  if (bookCfg?.imagesDir) candidates.push(bookCfg.imagesDir);
  candidates.push(path.join(rootDir, 'web', 'assets'));

  for (const dir of candidates) {
    try {
      const entries = await fs.readdir(dir);
      const isWebAssets = path.resolve(dir) === path.resolve(rootDir, 'web', 'assets');
      const matched = entries
        .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
        .filter((f) => !/_photo_/i.test(f))
        .filter((f) => (!isWebAssets ? true : f.startsWith(`${bookCfg?.id || ''}_`)))
        .sort();
      if (matched.length > 0) {
        return matched.map((f) => path.join(dir, f));
      }
    } catch {}
  }
  return [];
}

async function callNanoBananaApi({ cfg, payload, fetchImpl = fetch, tokenProvider = getGcloudAccessToken }) {
  const headers = { 'Content-Type': 'application/json' };
  let url = cfg.endpoint;

  if (cfg.backend === 'vertex') {
    if (!cfg.project) {
      throw new Error('Vertex AI 호출에는 --project <PROJECT_ID> 또는 GOOGLE_CLOUD_PROJECT 설정이 필요합니다.');
    }
    const token = await tokenProvider();
    headers.Authorization = `Bearer ${token}`;
    headers['X-Goog-User-Project'] = cfg.project;
  } else {
    if (!cfg.apiKey) {
      throw new Error('Gemini API 호출에는 GEMINI_API_KEY 설정이 필요합니다.');
    }
    url = `${cfg.endpoint}?key=${encodeURIComponent(cfg.apiKey)}`;
  }

  const res = await fetchImpl(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`Nano Banana API 오류 (${res.status}): ${errBody.slice(0, 400)}`);
  }

  const json = await res.json();
  const parts = json?.candidates?.[0]?.content?.parts || [];
  const imgPart = parts.find((p) => p.inlineData?.data);
  if (!imgPart?.inlineData?.data) {
    throw new Error('Nano Banana 응답에 생성된 이미지 데이터가 없습니다.');
  }
  return {
    buffer: Buffer.from(imgPart.inlineData.data, 'base64'),
    mimeType: imgPart.inlineData.mimeType || 'image/jpeg',
  };
}

export async function stylizeBookImages(opts = {}, { rootDir = ROOT, envOptions = {}, fetchImpl = fetch, tokenProvider = getGcloudAccessToken } = {}) {
  const env = await loadBookToVideoEnv(rootDir, envOptions);
  const bookCfg = await getBook(opts.book || 'sonagi', rootDir, envOptions);
  if (!bookCfg && !opts.inputDir) {
    throw new Error(`작품을 찾을 수 없습니다: ${opts.book}`);
  }

  const styleKey = opts.style && STYLE_PROMPTS[opts.style] ? opts.style : 'photoreal_35mm';
  const stylePreset = STYLE_PROMPTS[styleKey];
  const cfg = resolveBackendConfig({
    backend: opts.backend || 'auto',
    project: opts.project || '',
    location: opts.location || 'global',
    model: opts.model || '',
    env,
  });

  const sources = await discoverSourceImages(bookCfg, opts.inputDir, rootDir);
  if (sources.length === 0) {
    throw new Error(`변환할 원본 이미지를 찾지 못했습니다 (작품: ${opts.book}).`);
  }

  const limited = Number.isFinite(opts.maxImages) && opts.maxImages > 0 ? sources.slice(0, opts.maxImages) : sources;
  const bookId = bookCfg?.id || opts.book || 'custom';
  const outDir = opts.outDir
    ? path.resolve(rootDir, opts.outDir)
    : path.join(rootDir, '04_assets', 'photoreal', bookId);

  const budgetCapUsd = Number.isFinite(opts.budgetCapUsd) && opts.budgetCapUsd > 0 ? opts.budgetCapUsd : 1.0;
  const estimatedUsd = Number((limited.length * stylePreset.unitCostUsd).toFixed(3));
  const summary = {
    book: bookId,
    style: styleKey,
    styleLabel: stylePreset.label,
    backend: cfg.backend,
    model: cfg.model,
    project: cfg.project || null,
    outDir,
    dryRun: Boolean(opts.dryRun),
    budgetCapUsd,
    estimatedCostUsd: estimatedUsd,
    items: [],
  };

  if (opts.dryRun) {
    for (let i = 0; i < limited.length; i++) {
      const src = limited[i];
      const outName = `${bookId}_photo_${String(i + 1).padStart(2, '0')}.jpg`;
      summary.items.push({
        index: i + 1,
        source: src,
        output: path.join(outDir, outName),
        status: 'dry_run',
      });
    }
    return summary;
  }

  if (estimatedUsd > budgetCapUsd) {
    throw new Error(
      `[크레딧 안전장치] 예상 비용($${estimatedUsd})이 상한($${budgetCapUsd})을 초과해 중단했습니다. ` +
      `--max 장수를 줄이거나 --budget-cap ${Math.ceil(estimatedUsd)} 옵션을 명시해 주세요.`
    );
  }

  await fs.mkdir(outDir, { recursive: true });
  let referencePath = opts.reference ? path.resolve(rootDir, opts.reference) : '';

  for (let i = 0; i < limited.length; i++) {
    const src = limited[i];
    const outName = `${bookId}_photo_${String(i + 1).padStart(2, '0')}.jpg`;
    const outPath = path.join(outDir, outName);

    if (!opts.force) {
      try {
        const st = await fs.stat(outPath);
        if (st.size > 5000) {
          if (!referencePath) referencePath = outPath;
          summary.items.push({ index: i + 1, source: src, output: outPath, status: 'reused' });
          continue;
        }
      } catch {}
    }

    const srcBuf = await fs.readFile(src);
    let refBuf = null;
    if (referencePath) {
      try {
        refBuf = await fs.readFile(referencePath);
      } catch {}
    }

    const prompt = refBuf ? stylePreset.basePrompt + stylePreset.consistencySuffix : stylePreset.basePrompt;
    const payload = buildNanoBananaPayload({
      prompt,
      sourceBase64: srcBuf.toString('base64'),
      sourceMime: guessMime(src),
      referenceBase64: refBuf ? refBuf.toString('base64') : '',
      referenceMime: referencePath ? guessMime(referencePath) : 'image/jpeg',
    });

    const result = await callNanoBananaApi({ cfg, payload, fetchImpl, tokenProvider });
    await fs.writeFile(outPath, result.buffer);
    if (!referencePath) referencePath = outPath;

    summary.items.push({
      index: i + 1,
      source: src,
      output: outPath,
      bytes: result.buffer.length,
      status: 'generated',
    });
  }

  await fs.writeFile(path.join(outDir, 'photoreal_manifest.json'), JSON.stringify(summary, null, 2), 'utf8');
  return summary;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(`BookToVideo — Nano Banana 실사 사진 변환기
사용법:
  node scripts/stylize_photoreal_nanobanana.mjs --book <sonagi|heungbu|id> [옵션]

옵션:
  --style <photoreal_35mm|vintage_film|korean_period_drama>  변환 스타일 (기본: photoreal_35mm)
  --backend <auto|vertex|gemini>                             인증 방식 (기본: auto — Vertex AI 우선)
  --project <PROJECT_ID>                                     Google Cloud 프로젝트 ID (Ultra 크레딧)
  --model <MODEL_ID>                                         기본: ${DEFAULT_NANO_BANANA_MODEL}
  --reference <FILE>                                         캐릭터 일관성 기준 사진 경로
  --max <N>                                                  최대 변환 장수 제한
  --dry-run                                                  실제 API 호출 없이 계획·예상 비용 확인
  --force                                                    기존 결과물 덮어쓰기`);
    return;
  }

  const res = await stylizeBookImages(opts);
  console.log(`\n=== [Nano Banana 실사 변환 ${res.dryRun ? 'DRY-RUN' : '완료'}] ===`);
  console.log(`작품:       ${res.book}`);
  console.log(`스타일:     ${res.styleLabel}`);
  console.log(`백엔드:     ${res.backend} (${res.model}${res.project ? `, project=${res.project}` : ''})`);
  console.log(`대상 장수:  ${res.items.length}장 (예상 비용: ~$${res.estimatedCostUsd} ≈ ${Math.round(res.estimatedCostUsd * 1400)}원)`);
  console.log(`출력 폴더:  ${res.outDir}`);
  for (const item of res.items) {
    console.log(`  [${item.index}] ${item.status}: ${path.basename(item.source)} -> ${path.basename(item.output)}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[Nano Banana 오류]', err.message);
    process.exit(1);
  });
}
