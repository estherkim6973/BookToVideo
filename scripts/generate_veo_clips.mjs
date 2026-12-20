#!/usr/bin/env node
/**
 * BookToVideo — Google Veo 3.1 (Vertex AI) & Gemini Omni Image-to-Video Generator
 *
 * Turns photorealistic stills (or illustrations) into moving cinema MP4 clips
 * using your Google AI Ultra $100/mo Google Cloud credit via Vertex AI Veo 3.1 GA.
 *
 * Usage:
 *   node scripts/generate_veo_clips.mjs --book sonagi --source photoreal --max-clips 3 --dry-run
 *   node scripts/generate_veo_clips.mjs --book sonagi --source photoreal --project gen-lang-client-0117686963 --max-clips 3
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { ROOT, getBook, loadBookToVideoEnv } from './book_registry.mjs';

const execFileAsync = promisify(execFile);

export const VEO_MODELS = {
  'veo-3.1-fast-generate-001': {
    label: 'Veo 3.1 Fast (Vertex AI GA · 가성비 추천)',
    costPerSecUsd: 0.15,
    backend: 'vertex',
  },
  'veo-3.1-generate-001': {
    label: 'Veo 3.1 Standard (Vertex AI GA · 최고 화질)',
    costPerSecUsd: 0.4,
    backend: 'vertex',
  },
  'gemini-omni-1.2-flash': {
    label: 'Gemini Omni 1.2 Flash (Gemini API · 초저가)',
    costPerSecUsd: 0.05,
    backend: 'gemini',
  },
};

const DEFAULT_MOTION_PROMPTS = {
  sonagi: [
    'Subtle cinematic 35mm camera dolly-in: gentle golden-hour breeze ripples the clear shallow stream water and sways wild cosmos flowers, the girl dips her fingers softly in the water while the boy watches shyly from the bank. Natural atmospheric motion, no sudden cuts.',
    'Gentle cinematic camera pan across the sunlit stepping stones: sparkling water splashes as a small pebble drops into the stream, autumn leaves drift slowly downstream, natural hair and sweater movement in breeze.',
    'Slow serene 35mm camera pull-back on a golden autumn hillside: tall silver reeds and purple balloon flowers sway softly in the mountain breeze as the two children smile quietly.',
    'Dramatic cinematic slow push-in during a sudden autumn rainstorm: heavy diagonal rain streaks pour down over wet fields while the two children shelter quietly inside the dry sorghum haystack, subtle breathing and blinking.',
    'Poignant slow cinematic dolly-out at twilight: glowing amber sunset reflects off wet stepping stones and rippling stream water while purple wildflowers drift past the quiet boy standing alone.',
  ],
  heungbu: [
    'Lively cinematic camera push-in: expressive comedic moment in a sunlit Joseon-era courtyard kitchen, subtle dust motes in warm light, authentic cloth and natural human motion.',
    'Warm golden sunlight filters across a rustic Joseon village lane, gentle breeze moves thatched eaves and autumn leaves.',
    'Gentle close-up camera move: a small barn swallow flutters its wings softly beside a caring villager on a wooden porch.',
    'Exciting joyful cinematic camera pull-back: golden gourd splits open with warm sparkling sunlight and billowing steam in a traditional Korean courtyard.',
    'Dynamic comic action shot with swirling dust and startled motion under a dramatic cloudy sky in a Joseon courtyard.',
    'Heartwarming golden-hour sunset shot at a traditional wooden gate with soft wind and peaceful reconciliation.',
  ],
};

export function parseArgs(argv) {
  const opts = {
    book: 'sonagi',
    source: 'photoreal', // photoreal | watercolor
    model: 'veo-3.1-fast-generate-001',
    project: '',
    location: 'us-central1',
    durationSec: 4, // Frugal credit-saving default (~$0.60/clip)
    aspectRatio: '16:9',
    resolution: '720p',
    generateAudio: false,
    maxClips: 1, // Frugal default: 1 pilot clip first
    budgetCapUsd: 2.0, // Hard stop if estimated cost exceeds cap
    inputDir: '',
    outDir: '',
    dryRun: false,
    force: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--book' && argv[i + 1]) opts.book = argv[++i];
    else if (a === '--source' && argv[i + 1]) opts.source = argv[++i];
    else if (a === '--model' && argv[i + 1]) opts.model = argv[++i];
    else if (a === '--project' && argv[i + 1]) opts.project = argv[++i];
    else if (a === '--location' && argv[i + 1]) opts.location = argv[++i];
    else if (a === '--duration' && argv[i + 1]) opts.durationSec = Number.parseInt(argv[++i], 10);
    else if (a === '--aspect' && argv[i + 1]) opts.aspectRatio = argv[++i];
    else if (a === '--resolution' && argv[i + 1]) opts.resolution = argv[++i];
    else if (a === '--with-audio') opts.generateAudio = true;
    else if (a === '--max-clips' && argv[i + 1]) opts.maxClips = Number.parseInt(argv[++i], 10);
    else if (a === '--budget-cap' && argv[i + 1]) opts.budgetCapUsd = Number.parseFloat(argv[++i]);
    else if (a === '--input' && argv[i + 1]) opts.inputDir = argv[++i];
    else if (a === '--out' && argv[i + 1]) opts.outDir = argv[++i];
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--force') opts.force = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (!a.startsWith('--') && i === 0) opts.book = a;
  }

  if (![4, 6, 8].includes(opts.durationSec)) {
    opts.durationSec = 4;
  }
  return opts;
}

export function estimateVeoCostUsd({ clipCount, durationSec = 6, model = 'veo-3.1-fast-generate-001' }) {
  const info = VEO_MODELS[model] || VEO_MODELS['veo-3.1-fast-generate-001'];
  return Number((clipCount * durationSec * info.costPerSecUsd).toFixed(2));
}

export function buildVeoRequestBody({ prompt, imageBase64, mimeType = 'image/jpeg', durationSec = 6, aspectRatio = '16:9', resolution = '720p', generateAudio = false }) {
  return {
    instances: [
      {
        prompt,
        image: {
          bytesBase64Encoded: imageBase64,
          mimeType,
        },
      },
    ],
    parameters: {
      aspectRatio,
      durationSeconds: durationSec,
      resolution,
      sampleCount: 1,
      generateAudio,
    },
  };
}

function guessMime(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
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

async function discoverInputStills({ bookId, bookCfg, source, inputDir, rootDir }) {
  const candidates = [];
  if (inputDir) candidates.push({ dir: path.resolve(rootDir, inputDir), pattern: /\.(jpe?g|png|webp)$/i });
  if (source === 'photoreal') {
    candidates.push({ dir: path.join(rootDir, '04_assets', 'photoreal', bookId), pattern: /\.(jpe?g|png|webp)$/i });
    candidates.push({ dir: path.join(rootDir, 'web', 'assets'), pattern: new RegExp(`^${bookId}_photo_\\d+\\.(jpe?g|png|webp)$`, 'i') });
  }
  if (bookCfg?.imagesDir) {
    candidates.push({ dir: bookCfg.imagesDir, pattern: /\.(jpe?g|png|webp)$/i });
  }
  candidates.push({ dir: path.join(rootDir, 'web', 'assets'), pattern: new RegExp(`^${bookId}_\\d+\\.(jpe?g|png|webp)$`, 'i') });

  for (const c of candidates) {
    try {
      const files = (await fs.readdir(c.dir)).filter((f) => c.pattern.test(f)).sort();
      if (files.length > 0) {
        return files.map((f) => path.join(c.dir, f));
      }
    } catch {}
  }
  return [];
}

async function runVertexVeoJob({ project, location, model, body, fetchImpl = fetch, tokenProvider = getGcloudAccessToken, pollIntervalMs = 5000, maxPolls = 60 }) {
  if (!project) {
    throw new Error('Vertex AI Veo 호출에는 --project <PROJECT_ID> 또는 GOOGLE_CLOUD_PROJECT 설정이 필요합니다.');
  }
  const token = await tokenProvider();
  const baseHost = `https://${location}-aiplatform.googleapis.com/v1/projects/${project}/locations/${location}/publishers/google/models/${model}`;
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    'X-Goog-User-Project': project,
  };

  const startRes = await fetchImpl(`${baseHost}:predictLongRunning`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (!startRes.ok) {
    const errText = await startRes.text().catch(() => '');
    throw new Error(`Vertex AI Veo 시작 오류 (${startRes.status}): ${errText.slice(0, 400)}`);
  }

  const startJson = await startRes.json();
  const opName = startJson.name;
  if (!opName) {
    throw new Error('Veo LongRunning Operation 이름을 받지 못했습니다.');
  }

  for (let i = 0; i < maxPolls; i++) {
    if (i > 0 && pollIntervalMs > 0) {
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
    const pollRes = await fetchImpl(`${baseHost}:fetchPredictOperation`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ operationName: opName }),
    });
    if (!pollRes.ok) {
      const errText = await pollRes.text().catch(() => '');
      throw new Error(`Veo 상태 조회 오류 (${pollRes.status}): ${errText.slice(0, 300)}`);
    }
    const op = await pollRes.json();
    if (!op.done) continue;
    if (op.error) {
      throw new Error(`Veo 생성 실패: ${op.error.message || JSON.stringify(op.error)}`);
    }
    const videos = op.response?.videos || op.response?.predictions || [];
    const first = videos[0];
    if (first?.bytesBase64Encoded) {
      return Buffer.from(first.bytesBase64Encoded, 'base64');
    }
    if (first?.gcsUri) {
      throw new Error(`결과가 GCS에 저장되었습니다(${first.gcsUri}). --storage-uri 없이 호출하거나 gsutil로 내려받으세요.`);
    }
    throw new Error('Veo 완료 응답에서 MP4 데이터를 찾지 못했습니다.');
  }

  throw new Error('Veo 영상 생성 대기 시간 초과 (타임아웃)');
}

export async function generateVeoClipsForBook(
  opts = {},
  { rootDir = ROOT, envOptions = {}, fetchImpl = fetch, tokenProvider = getGcloudAccessToken, pollIntervalMs = 5000 } = {}
) {
  const env = await loadBookToVideoEnv(rootDir, envOptions);
  const bookCfg = await getBook(opts.book || 'sonagi', rootDir, envOptions);
  const bookId = bookCfg?.id || opts.book || 'sonagi';
  const project = opts.project || env.GOOGLE_CLOUD_PROJECT || env.GCLOUD_PROJECT || '';
  const location = opts.location || env.GOOGLE_CLOUD_LOCATION || 'us-central1';
  const model = opts.model || env.VEO_MODEL || 'veo-3.1-fast-generate-001';
  const durationSec = opts.durationSec || 4;
  const maxClips = Number.isFinite(opts.maxClips) && opts.maxClips > 0 ? opts.maxClips : 1;
  const budgetCapUsd = Number.isFinite(opts.budgetCapUsd) && opts.budgetCapUsd > 0 ? opts.budgetCapUsd : 2.0;

  const stills = await discoverInputStills({
    bookId,
    bookCfg,
    source: opts.source || 'photoreal',
    inputDir: opts.inputDir || '',
    rootDir,
  });
  if (stills.length === 0) {
    throw new Error(`Veo 입력용 스틸 이미지를 찾지 못했습니다 (작품: ${bookId}).`);
  }

  const targets = stills.slice(0, maxClips);
  const outDir = opts.outDir ? path.resolve(rootDir, opts.outDir) : path.join(rootDir, '04_assets', 'clips', bookId);
  const prompts = DEFAULT_MOTION_PROMPTS[bookId] || [];
  const estimatedUsd = estimateVeoCostUsd({ clipCount: targets.length, durationSec, model });

  const report = {
    book: bookId,
    model,
    modelLabel: VEO_MODELS[model]?.label || model,
    project: project || null,
    location,
    durationSec,
    aspectRatio: opts.aspectRatio || '16:9',
    resolution: opts.resolution || '720p',
    outDir,
    dryRun: Boolean(opts.dryRun),
    budgetCapUsd,
    estimatedCostUsd: estimatedUsd,
    monthlyUltraCreditPct: Number(((estimatedUsd / 100) * 100).toFixed(1)),
    clips: [],
  };

  if (opts.dryRun) {
    for (let i = 0; i < targets.length; i++) {
      const prompt = prompts[i] || 'Subtle cinematic 35mm slow camera motion with natural breeze and soft lighting.';
      report.clips.push({
        index: i + 1,
        image: targets[i],
        output: path.join(outDir, `scene_${String(i + 1).padStart(2, '0')}_veo.mp4`),
        prompt,
        status: 'dry_run',
      });
    }
    return report;
  }

  if (estimatedUsd > budgetCapUsd) {
    throw new Error(
      `[크레딧 안전장치] 예상 비용($${estimatedUsd})이 상한($${budgetCapUsd})을 초과해 실행을 중단했습니다. ` +
      `--max-clips 또는 --duration을 줄이거나, 의도된 실행이라면 --budget-cap ${Math.ceil(estimatedUsd)} 옵션을 명시해 주세요.`
    );
  }

  await fs.mkdir(outDir, { recursive: true });

  for (let i = 0; i < targets.length; i++) {
    const imgPath = targets[i];
    const outPath = path.join(outDir, `scene_${String(i + 1).padStart(2, '0')}_veo.mp4`);
    const prompt = prompts[i] || 'Subtle cinematic 35mm slow camera motion with natural breeze and soft lighting.';

    if (!opts.force) {
      try {
        const st = await fs.stat(outPath);
        if (st.size > 50_000) {
          report.clips.push({ index: i + 1, image: imgPath, output: outPath, prompt, status: 'reused' });
          continue;
        }
      } catch {}
    }

    const imgBuf = await fs.readFile(imgPath);
    const body = buildVeoRequestBody({
      prompt,
      imageBase64: imgBuf.toString('base64'),
      mimeType: guessMime(imgPath),
      durationSec,
      aspectRatio: report.aspectRatio,
      resolution: report.resolution,
      generateAudio: Boolean(opts.generateAudio),
    });

    const mp4Buf = await runVertexVeoJob({
      project,
      location,
      model,
      body,
      fetchImpl,
      tokenProvider,
      pollIntervalMs,
    });
    await fs.writeFile(outPath, mp4Buf);
    report.clips.push({
      index: i + 1,
      image: imgPath,
      output: outPath,
      bytes: mp4Buf.length,
      prompt,
      status: 'generated',
    });
  }

  await fs.writeFile(path.join(outDir, 'veo_manifest.json'), JSON.stringify(report, null, 2), 'utf8');
  return report;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(`BookToVideo — Google Veo 3.1 (Vertex AI) 움직이는 실사 클립 생성기
사용법:
  node scripts/generate_veo_clips.mjs --book <sonagi|heungbu|id> [옵션]

옵션:
  --source <photoreal|watercolor>      입력 이미지 소스 (기본: photoreal)
  --project <PROJECT_ID>               Google Cloud 프로젝트 ID (Ultra 월 $100 크레딧)
  --location <REGION>                  Vertex AI 리전 (기본: us-central1)
  --model <MODEL_ID>                   기본: veo-3.1-fast-generate-001
  --duration <4|6|8>                   클립 길이 초 (기본: 6)
  --max-clips <N>                      최대 생성 클립 수 안전장치 (기본: 3)
  --with-audio                         Veo 자체 효과음/환경음 함께 생성
  --dry-run                            API 호출 없이 예상 비용 및 프롬프트만 확인
  --force                              기존 클립 덮어쓰기`);
    return;
  }

  const res = await generateVeoClipsForBook(opts);
  console.log(`\n=== [Google Veo 3.1 영상 생성 ${res.dryRun ? 'DRY-RUN' : '완료'}] ===`);
  console.log(`작품:       ${res.book}`);
  console.log(`모델:       ${res.modelLabel}`);
  console.log(`프로젝트:   ${res.project || '(미설정 — --project 또는 GOOGLE_CLOUD_PROJECT 필요)'} (${res.location})`);
  console.log(`클립 수:    ${res.clips.length}개 × ${res.durationSec}초 (${res.resolution} ${res.aspectRatio})`);
  console.log(`예상 비용:  ~$${res.estimatedCostUsd} (월 $100 Ultra 크레딧의 약 ${res.monthlyUltraCreditPct}%)`);
  console.log(`출력 폴더:  ${res.outDir}`);
  for (const c of res.clips) {
    console.log(`  [${c.index}] ${c.status}: ${path.basename(c.image)} -> ${path.basename(c.output)}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[Veo 오류]', err.message);
    process.exit(1);
  });
}
