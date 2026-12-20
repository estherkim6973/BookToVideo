#!/usr/bin/env node
/**
 * BookToVideo Unified Pipeline Orchestrator
 *
 * Dynamically loads works from books.json + auto-discovered 02_ocr_text/NN_<name>/ folders.
 *
 * Usage:
 *   node scripts/run_pipeline.mjs --list
 *   node scripts/run_pipeline.mjs sonagi
 *   node scripts/run_pipeline.mjs 03
 *   node scripts/run_pipeline.mjs all [--dry-run | --live-upload] [--regen-audio]
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { renderBookVideo } from './render_video.mjs';
import {
  ROOT,
  loadBooks,
  getBook,
  getDriveSeparationInfo,
  loadBookToVideoEnv,
} from './book_registry.mjs';

const execFileAsync = promisify(execFile);

async function exists(p) {
  if (!p) return false;
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export function parseCliArgs(argv = process.argv.slice(2)) {
  const opts = {
    target: null,
    list: false,
    help: false,
    regenAudio: false,
    forceDryRun: false,
    liveUpload: false,
    syncSrt: true,
  };

  for (const arg of argv) {
    if (arg === '--list' || arg === '-l') {
      opts.list = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--regen-audio') {
      opts.regenAudio = true;
    } else if (arg === '--dry-run') {
      opts.forceDryRun = true;
    } else if (arg === '--live-upload') {
      opts.liveUpload = true;
    } else if (arg === '--no-sync-srt') {
      opts.syncSrt = false;
    } else if (!arg.startsWith('--') && !opts.target) {
      opts.target = arg;
    }
  }

  if (!opts.target && !opts.list && !opts.help) {
    opts.target = 'sonagi';
  }
  return opts;
}

function printHelp() {
  console.log(`BookToVideo 통합 파이프라인 사용법:
  node scripts/run_pipeline.mjs --list                       등록·자동발견된 모든 작품 목록 보기
  node scripts/run_pipeline.mjs <작품ID|번호|폴더명> [옵션]   단일 작품 실행 (예: sonagi, heungbu, 03, 03_심청전)
  node scripts/run_pipeline.mjs all [옵션]                   OCR·대본이 준비된 모든 작품 순차 실행

옵션:
  --list           books.json 및 02_ocr_text/ 자동발견 작품 목록 출력
  --regen-audio    기존 TTS 음성이 있어도 Gemini AI 음성 다시 생성
  --dry-run        OAuth 설정 여부와 관계없이 유튜브 업로드를 dry-run으로 강제
  --live-upload    유튜브 실제 비공개(private) 업로드 시도 (OAuth 설정 필요)
  --no-sync-srt    렌더링 전 SRT 자동 싱크 비활성화
  -h, --help       도움말 출력`);
}

export async function listBooks(rootDir = ROOT) {
  const [books, drive] = await Promise.all([
    loadBooks(rootDir),
    getDriveSeparationInfo(rootDir),
  ]);

  console.log(`\n========== [BookToVideo 작품 목록 (총 ${books.length}건)] ==========`);
  console.log(`원본 사진 폴더 (RAW):   ${drive.rawDir} [${drive.rawDirSource}]`);
  console.log(`최종 영상 폴더 (FINAL): ${drive.finalDir} [${drive.finalDirSource}]`);
  console.log(
    `Google Drive 분리 상태: ${drive.driveSeparated ? '분리됨 (안전)' : drive.gitInsideDriveWarning ? '경고 (.git이 Drive 내부에 있음!)' : '로컬 기본 경로'}`
  );
  if (drive.warningMessage) {
    console.log(`  ※ ${drive.warningMessage}`);
  }
  console.log('');

  if (books.length === 0) {
    console.log('등록되거나 자동발견된 작품이 없습니다.');
    return books;
  }

  for (const b of books) {
    const [ocrOk, scriptOk, srtOk, outOk] = await Promise.all([
      exists(b.ocrFile),
      exists(b.scriptFile),
      exists(b.srtPath),
      exists(b.outPath),
    ]);
    const tag = b.source === 'config' ? '[설정됨]  ' : '[자동발견]';
    const ready = ocrOk && scriptOk ? '실행가능' : '준비미완';
    console.log(
      `${tag} ${b.number ? `[${b.number}] ` : ''}${b.id.padEnd(16)} | ${b.shortTitle} (${ready})`
    );
    console.log(
      `           OCR=${ocrOk ? 'OK' : '없음'} | 대본=${scriptOk ? 'OK' : '없음'} | SRT=${srtOk ? 'OK' : '없음'} | MP4=${outOk ? 'OK' : '없음'} | 화풍=${b.artStyle}`
    );
    console.log(`           출력: ${b.outPath}`);
  }
  console.log('');
  return books;
}

export async function runPipeline(bookKey, opts = {}) {
  const rootDir = opts.rootDir || ROOT;
  const envOptions = opts.envOptions || {};
  const cfg = await getBook(bookKey, rootDir, envOptions);
  if (!cfg) {
    const books = await loadBooks(rootDir, envOptions);
    const available = books.map((b) => b.id).join(', ') || '없음';
    throw new Error(`알 수 없는 작품: ${bookKey} (사용 가능: ${available} / 전체 확인: --list)`);
  }

  const loadedEnv = await loadBookToVideoEnv(rootDir, envOptions);
  const childEnv = { ...process.env, ...loadedEnv };
  const resolveScript = async (relScript) => {
    const inRoot = path.join(rootDir, relScript);
    if (await exists(inRoot)) return inRoot;
    return path.join(ROOT, relScript);
  };

  const report = {
    book: cfg.id,
    title: cfg.title,
    source: cfg.source,
    startedAt: new Date().toISOString(),
    stages: {},
  };

  console.log(`\n========== [BookToVideo 통합 파이프라인 시작: ${cfg.id} (${cfg.shortTitle})] ==========`);

  // Stage 1-2: Verify OCR output
  const ocrOk = await exists(cfg.ocrFile);
  report.stages.ocr = { ok: ocrOk, file: cfg.ocrFile };
  if (!ocrOk) throw new Error(`OCR 파일이 없습니다: ${cfg.ocrFile}`);
  const ocrStat = await fs.stat(cfg.ocrFile);
  console.log(`[1/5 OCR 확인] OK (${(ocrStat.size / 1024).toFixed(1)} KB)`);

  // Stage 3: Verify Script & SRT
  const scriptOk = await exists(cfg.scriptFile);
  const srtOk = await exists(cfg.srtPath);
  report.stages.script = { ok: scriptOk, scriptFile: cfg.scriptFile, srtOk, srtFile: cfg.srtPath };
  if (!scriptOk) throw new Error(`대본 파일이 없습니다: ${cfg.scriptFile}`);
  console.log(`[2/5 대본/자막 확인] 대본=OK, SRT=${srtOk ? 'OK' : '없음(렌더링 시 대본 기반 자동 생성 시도)'}`);

  // Stage 4: Voiceover (reuse if exists unless --regen-audio)
  if (opts.regenAudio || !(await exists(cfg.audioPath))) {
    console.log(`[3/5 음성 생성] Gemini AI TTS 실행 (${cfg.ttsTarget})...`);
    const ttsScript = await resolveScript(path.join('scripts', 'generate_tts_gemini.mjs'));
    await execFileAsync(process.execPath, [ttsScript, cfg.ttsTarget], {
      maxBuffer: 10 * 1024 * 1024,
      env: childEnv,
    });
  } else {
    console.log(`[3/5 음성 확인] 기존 Gemini AI 음성 재사용: ${cfg.audioPath}`);
  }
  const audioStat = await fs.stat(cfg.audioPath);
  report.stages.audio = { ok: audioStat.size > 0, file: cfg.audioPath, sizeBytes: audioStat.size };

  // Stage 5: Automated MP4 Render (FFmpeg + Ken Burns + auto-synced Korean subtitles)
  const syncSrt = opts.syncSrt !== false;
  const renderFn = opts.renderVideo || renderBookVideo;
  console.log(`[4/5 영상 자동 렌더링] FFmpeg 시작 (SRT 자동 싱크=${syncSrt ? 'ON' : 'OFF'})...`);
  const renderInfo = await renderFn({
    book: cfg.id,
    imagesDir: cfg.imagesDir,
    audioPath: cfg.audioPath,
    srtPath: syncSrt || srtOk ? cfg.srtPath : null,
    outPath: cfg.outPath,
    syncSrt,
    scriptPath: cfg.scriptFile,
    tracksDir: cfg.tracksDir || null,
  });

  if (renderInfo.srtSync) {
    console.log(
      `[4/5 자막 싱크] mode=${renderInfo.srtSync.mode}, cues=${renderInfo.srtSync.cueCount}, ` +
      `audio=${Number(renderInfo.srtSync.audioDurationSec || 0).toFixed(1)}s, ` +
      `syncedEnd=${Number(renderInfo.srtSync.syncedEndSec || 0).toFixed(1)}s`
    );
  }

  // Stage 6: QA Gate
  const qaPass = renderInfo.sizeBytes > 100_000 && renderInfo.durationSec > 5;
  report.stages.render = { ok: qaPass, ...renderInfo };
  if (!qaPass) throw new Error('QA 실패: 출력 MP4가 너무 작거나 짧습니다.');
  console.log(
    `[4/5 QA 검증] PASS (${(renderInfo.sizeBytes / 1024 / 1024).toFixed(2)} MB, ` +
    `${renderInfo.durationSec.toFixed(1)}초, ${renderInfo.width}x${renderInfo.height})`
  );

  // Stage 7: YouTube Upload (always safe private default; dry-run unless OAuth creds exist or --live-upload)
  const homeDir = os.homedir();
  const clientSecretPath =
    loadedEnv.YOUTUBE_CLIENT_SECRET_PATH ||
    path.join(homeDir, '.booktovideo', 'youtube_client_secret.json');
  const tokenPath =
    loadedEnv.YOUTUBE_TOKEN_PATH ||
    path.join(homeDir, '.booktovideo', 'youtube_token.json');

  const [hasClientSecret, hasToken] = await Promise.all([
    exists(clientSecretPath),
    exists(tokenPath),
  ]);
  const hasOAuthReady = hasClientSecret && hasToken;

  let dryRun;
  if (opts.forceDryRun) {
    dryRun = true;
  } else if (opts.liveUpload) {
    dryRun = false;
  } else {
    dryRun = !hasOAuthReady;
  }

  if (dryRun && hasClientSecret && !hasToken && !opts.forceDryRun) {
    console.log(
      `[5/5 유튜브 업로드 안내] OAuth 시크릿은 확인되었으나 토큰(${tokenPath})이 없어 안전 모드(DRY-RUN)로 전환합니다. ` +
      `실제 업로드 전 'node scripts/upload_youtube_private.mjs --auth'로 로그인해 주세요.`
    );
  }

  const tagsCsv = Array.isArray(cfg.tags) ? cfg.tags.join(',') : String(cfg.tags || '');
  const uploadScript = await resolveScript(path.join('scripts', 'upload_youtube_private.mjs'));
  const uploadArgs = [
    uploadScript,
    '--file', cfg.outPath,
    '--title', cfg.title,
    '--description', cfg.description,
    '--tags', tagsCsv,
    '--privacy', 'private',
  ];

  const syncedSrtCandidate = cfg.srtPath
    ? /\.synced\.srt$/i.test(cfg.srtPath)
      ? cfg.srtPath
      : cfg.srtPath.replace(/\.srt$/i, '') + '.synced.srt'
    : null;
  let finalSrtPath = null;
  for (const cand of [renderInfo.srtSync?.outPath, syncedSrtCandidate, cfg.srtPath]) {
    if (cand && (await exists(cand))) {
      finalSrtPath = cand;
      break;
    }
  }
  if (finalSrtPath) {
    uploadArgs.push('--srt', finalSrtPath);
  }
  if (dryRun) uploadArgs.push('--dry-run');

  console.log(
    `[5/5 유튜브 업로드] 모드: ${dryRun ? 'DRY-RUN (OAuth 설정 전 안전 검증)' : 'PRIVATE 실제 업로드'}`
  );
  const { stdout: upOut } = await execFileAsync(process.execPath, uploadArgs, {
    maxBuffer: 10 * 1024 * 1024,
    env: childEnv,
  });
  if (upOut.trim()) console.log(upOut.trim());
  report.stages.upload = {
    ok: true,
    dryRun,
    mode: dryRun ? 'dry-run' : 'private',
    srtPath: finalSrtPath,
    stdout: upOut.trim(),
  };

  report.finishedAt = new Date().toISOString();
  const reportPath = cfg.reportPath;
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`========== [완료! 리포트 저장: ${reportPath}] ==========\n`);
  return report;
}

export async function runAllPipelines(opts = {}) {
  const rootDir = opts.rootDir || ROOT;
  const books = await loadBooks(rootDir);
  const completed = [];
  const skipped = [];

  console.log(`\n========== [BookToVideo 전체 파이프라인 검사: 총 ${books.length}개 작품] ==========`);
  for (const book of books) {
    const [ocrOk, scriptOk] = await Promise.all([
      exists(book.ocrFile),
      exists(book.scriptFile),
    ]);

    if (!ocrOk || !scriptOk) {
      const reason = `OCR=${ocrOk ? 'OK' : '없음'}, 대본=${scriptOk ? 'OK' : '없음'}`;
      console.log(
        `[건너뜀] ${book.id} (${book.shortTitle}) — 아직 준비되지 않은 작품(${reason})이므로 전체 실행에서 건너뜁니다.`
      );
      skipped.push({ id: book.id, title: book.shortTitle, ocrOk, scriptOk });
      continue;
    }

    const report = await runPipeline(book.id, opts);
    completed.push(report);
  }

  console.log(
    `========== [전체 파이프라인 요약] 실행 완료: ${completed.length}건, 건너뜀: ${skipped.length}건 ==========\n`
  );
  return { completed, skipped };
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));

  if (opts.help) {
    printHelp();
    return;
  }

  if (opts.list) {
    await listBooks(ROOT);
    return;
  }

  if (opts.target === 'all') {
    await runAllPipelines(opts);
  } else {
    await runPipeline(opts.target, opts);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[Pipeline] 오류:', err.message);
    process.exit(1);
  });
}
