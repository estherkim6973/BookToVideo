#!/usr/bin/env node
/**
 * BookToVideo Local Automation Pipeline Studio Server
 * Zero external dependencies — uses only Node.js built-in modules.
 *
 * Run:
 *   node web/server.mjs
 *   (or double-click start_studio.bat on Windows)
 */

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  ROOT,
  loadBooks,
  getBook,
  addBook,
  resolveStoragePaths,
  getDriveSeparationInfo,
  loadBookToVideoEnv,
} from '../scripts/book_registry.mjs';
import {
  GEMINI_VOICE_PRESETS,
  VALID_GEMINI_VOICES,
  synthesizeGeminiTts,
} from '../scripts/generate_tts_gemini.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = __dirname;
const IS_CLOUD_RUN = Boolean(process.env.K_SERVICE);
const PORT = process.env.PORT !== undefined ? Number(process.env.PORT) : IS_CLOUD_RUN ? 8080 : 3456;
const HOST = process.env.HOST || (IS_CLOUD_RUN ? '0.0.0.0' : '127.0.0.1');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.srt': 'text/plain; charset=utf-8',
};

async function statSafe(p) {
  if (!p) return null;
  try {
    return await fs.stat(p);
  } catch {
    return null;
  }
}

async function countFiles(dir, regex) {
  try {
    const entries = await fs.readdir(dir);
    return regex ? entries.filter((f) => regex.test(f)).length : entries.length;
  } catch {
    return 0;
  }
}

async function hasGeminiKey(rootDir, envOptions) {
  const env = await loadBookToVideoEnv(rootDir, envOptions);
  const key = String(env.GEMINI_API_KEY || '').trim();
  return Boolean(key && key !== 'your_api_key_here');
}

function validateSrtText(srt) {
  const normalized = (srt || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return { valid: false, cueCount: 0, errors: ['SRT 내용이 비어 있습니다.'], warnings: [] };
  }
  const blocks = normalized.split(/\n{2,}/);
  const errors = [];
  const warnings = [];
  const timeRe = /^(\d{2}):(\d{2}):(\d{2}),(\d{3})\s+-->\s+(\d{2}):(\d{2}):(\d{2}),(\d{3})$/;
  const toMs = (h, m, s, ms) => ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(ms);

  let prevEnd = -1;
  blocks.forEach((block, i) => {
    const lines = block.split('\n');
    const expectedIdx = i + 1;
    const idx = Number(lines[0]?.trim());
    if (idx !== expectedIdx) {
      errors.push(`블록 ${expectedIdx}: 순차 인덱스 오류 (예상 ${expectedIdx}, 실제 "${lines[0]?.trim() || ''}")`);
    }
    const tm = (lines[1] || '').trim().match(timeRe);
    if (!tm) {
      errors.push(`블록 ${expectedIdx}: 타임코드 형식 오류 (HH:MM:SS,mmm --> HH:MM:SS,mmm 필요)`);
      return;
    }
    const startMs = toMs(tm[1], tm[2], tm[3], tm[4]);
    const endMs = toMs(tm[5], tm[6], tm[7], tm[8]);
    if (endMs <= startMs) {
      errors.push(`블록 ${expectedIdx}: 종료 시간이 시작 시간보다 빠르거나 같습니다.`);
    }
    if (prevEnd > startMs) {
      errors.push(`블록 ${expectedIdx}: 이전 자막 종료(${prevEnd}ms)와 타임스탬프가 겹칩니다(${startMs}ms).`);
    }
    prevEnd = endMs;

    const captionText = lines.slice(2).join(' ').trim();
    if (!captionText) {
      errors.push(`블록 ${expectedIdx}: 자막 본문이 비어 있습니다.`);
    } else if (captionText.length > 65) {
      warnings.push(`블록 ${expectedIdx}: 자막 길이가 ${captionText.length}자로 다소 깁니다 (권장 ≤ 55자).`);
    }
  });

  return { valid: errors.length === 0, cueCount: blocks.length, errors, warnings };
}

async function readJsonBody(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 30 * 1024 * 1024) {
      const err = new Error('Payload too large');
      err.statusCode = 413;
      throw err;
    }
  }
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('올바른 JSON 요청 본문이 아닙니다.');
    err.statusCode = 400;
    throw err;
  }
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function formatSavedPath(rootDir, targetPath) {
  const rel = path.relative(rootDir, targetPath);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel.replace(/\\/g, '/');
  }
  return targetPath;
}

export function createStudioServer({
  rootDir = ROOT,
  webDir = WEB_DIR,
  envOptions = {},
  synthesizeTts = synthesizeGeminiTts,
} = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedWebDir = path.resolve(webDir);
  // Active jobs registry for SSE streaming
  const jobs = new Map();

  async function getOAuthState() {
    const env = await loadBookToVideoEnv(resolvedRoot, envOptions);
    const home = os.homedir();
    const clientSecretPath =
      env.YOUTUBE_CLIENT_SECRET_PATH ||
      path.join(home, '.booktovideo', 'youtube_client_secret.json');
    const tokenPath =
      env.YOUTUBE_TOKEN_PATH ||
      path.join(home, '.booktovideo', 'youtube_token.json');
    const [clientStat, tokenStat] = await Promise.all([
      statSafe(clientSecretPath),
      statSafe(tokenPath),
    ]);
    return {
      hasClientSecret: Boolean(clientStat),
      hasToken: Boolean(tokenStat),
      ready: Boolean(clientStat && tokenStat),
    };
  }

  async function getWorkspaceStatus() {
    const driveInfo = await getDriveSeparationInfo(resolvedRoot, envOptions);
    const [geminiOk, oauth, ffmpegWinStat, ffmpegPosixStat, rawCount, books] = await Promise.all([
      hasGeminiKey(resolvedRoot, envOptions),
      getOAuthState(),
      statSafe(path.join(resolvedRoot, 'tools', 'ffmpeg', 'ffmpeg.exe')),
      statSafe(path.join(resolvedRoot, 'tools', 'ffmpeg', 'ffmpeg')),
      countFiles(driveInfo.rawDir, /\.(pdf|jpe?g|png|webp)$/i),
      loadBooks(resolvedRoot, envOptions),
    ]);

    const works = {};
    for (const cfg of books) {
      const [ocrStat, pageCount, scriptStat, imgCount, audioStat, srtStat, mp4Stat, reportStat] =
        await Promise.all([
          statSafe(cfg.ocrFile),
          countFiles(cfg.ocrPagesDir, /\.txt$/i),
          statSafe(cfg.scriptFile),
          countFiles(cfg.imagesDir, /\.(jpe?g|png|webp)$/i),
          statSafe(cfg.audioPath),
          statSafe(cfg.srtPath),
          statSafe(cfg.outPath),
          statSafe(cfg.reportPath),
        ]);

      let srtValidation = null;
      if (srtStat) {
        const srtRaw = await fs.readFile(cfg.srtPath, 'utf8').catch(() => '');
        srtValidation = validateSrtText(srtRaw);
      }

      let lastReport = null;
      if (reportStat) {
        try {
          lastReport = JSON.parse(await fs.readFile(cfg.reportPath, 'utf8'));
        } catch {}
      }

      works[cfg.id] = {
        id: cfg.id,
        number: cfg.number,
        title: cfg.shortTitle || cfg.title,
        fullTitle: cfg.title,
        artStyle: cfg.artStyle,
        copyrightType: cfg.copyrightType,
        source: cfg.source,
        stages: {
          ocr: { ok: Boolean(ocrStat), sizeKb: ocrStat ? +(ocrStat.size / 1024).toFixed(1) : 0, pageCount },
          script: { ok: Boolean(scriptStat), sizeKb: scriptStat ? +(scriptStat.size / 1024).toFixed(1) : 0 },
          srt: { ok: Boolean(srtStat), validation: srtValidation },
          images: { ok: imgCount > 0, count: imgCount },
          audio: { ok: Boolean(audioStat), sizeMb: audioStat ? +(audioStat.size / 1024 / 1024).toFixed(2) : 0 },
          render: { ok: Boolean(mp4Stat), sizeMb: mp4Stat ? +(mp4Stat.size / 1024 / 1024).toFixed(2) : 0 },
        },
        lastReport,
      };
    }

    const loadedEnv = await loadBookToVideoEnv(resolvedRoot, envOptions);
    return {
      mode: IS_CLOUD_RUN ? 'cloud_run' : 'live',
      root: resolvedRoot,
      checkedAt: new Date().toISOString(),
      environment: {
        nodeVersion: process.version,
        platform: process.platform,
        cloudRun: IS_CLOUD_RUN,
        gcpProject: loadedEnv.GOOGLE_CLOUD_PROJECT || loadedEnv.GCLOUD_PROJECT || '',
        gcsBucket: loadedEnv.BOOKTOVIDEO_GCS_BUCKET || '',
        geminiApiKey: geminiOk,
        youtubeOAuth: oauth.hasClientSecret,
        youtubeTokenReady: oauth.hasToken,
        ffmpegPortable: Boolean(ffmpegWinStat || ffmpegPosixStat),
        rawPhotosCount: rawCount,
        driveSeparated: driveInfo.driveSeparated,
        rawDir: driveInfo.rawDir,
        finalDir: driveInfo.finalDir,
        rawDirSource: driveInfo.rawDirSource,
        finalDirSource: driveInfo.finalDirSource,
        gitInsideDriveWarning: driveInfo.gitInsideDriveWarning,
        driveWarningMessage: driveInfo.warningMessage,
      },
      works,
    };
  }

  async function listBooksPayload() {
    const books = await loadBooks(resolvedRoot, envOptions);
    const enriched = await Promise.all(
      books.map(async (b) => {
        const [ocrStat, scriptStat, srtStat, audioStat, outStat] = await Promise.all([
          statSafe(b.ocrFile),
          statSafe(b.scriptFile),
          statSafe(b.srtPath),
          statSafe(b.audioPath),
          statSafe(b.outPath),
        ]);
        return {
          ...b,
          ready: {
            ocr: Boolean(ocrStat),
            script: Boolean(scriptStat),
            srt: Boolean(srtStat),
            audio: Boolean(audioStat),
            render: Boolean(outStat),
          },
        };
      })
    );

    return {
      books: enriched,
      total: enriched.length,
      configuredCount: enriched.filter((b) => b.source === 'config').length,
      discoveredCount: enriched.filter((b) => b.source === 'discovered').length,
    };
  }

  async function pickBestSrtPath(cfg) {
    const candidates = [];
    if (cfg.srtPath) {
      const syncedFromSrt = /\.synced\.srt$/i.test(cfg.srtPath)
        ? cfg.srtPath
        : cfg.srtPath.replace(/\.srt$/i, '') + '.synced.srt';
      candidates.push(syncedFromSrt);
      if (syncedFromSrt !== cfg.srtPath) candidates.push(cfg.srtPath);
    }
    if (cfg.outPath) {
      candidates.push(cfg.outPath.replace(/\.[^.]+$/, '') + '.synced.srt');
    }
    for (const p of candidates) {
      if (await statSafe(p)) return p;
    }
    return null;
  }

  async function startPipelineJob({ action, book, regenAudio, dryRun, title, description, privacy, voiceName }) {
    const requestedBook = String(book || 'sonagi').trim();
    const isAll = requestedBook.toLowerCase() === 'all';
    const cfg = isAll ? null : await getBook(requestedBook, resolvedRoot, envOptions);

    if (!isAll && !cfg) {
      const err = new Error(`알 수 없는 작품입니다: ${requestedBook}`);
      err.statusCode = 400;
      throw err;
    }

    let scriptRel = 'scripts/run_pipeline.mjs';
    let args = [];

    if (action === 'run_pipeline') {
      scriptRel = 'scripts/run_pipeline.mjs';
      args = [isAll ? 'all' : cfg.id];
      if (regenAudio) args.push('--regen-audio');
      if (dryRun === false) {
        args.push('--live-upload');
      } else {
        args.push('--dry-run');
      }
    } else if (action === 'tts_single') {
      if (!cfg) {
        const err = new Error('단일 음성 생성에는 특정 작품 ID가 필요합니다.');
        err.statusCode = 400;
        throw err;
      }
      scriptRel = 'scripts/generate_tts_gemini.mjs';
      args = [cfg.ttsTarget || cfg.id];
      if (voiceName && VALID_GEMINI_VOICES.has(voiceName)) {
        args.push('--voice', voiceName);
      }
    } else if (action === 'tts_multivoice') {
      scriptRel = 'scripts/generate_multivoice_gemini.mjs';
      args = [];
    } else if (action === 'stylize_photoreal') {
      if (!cfg) {
        const err = new Error('실사 변환에는 특정 작품 ID가 필요합니다.');
        err.statusCode = 400;
        throw err;
      }
      scriptRel = 'scripts/stylize_photoreal_nanobanana.mjs';
      args = ['--book', cfg.id];
      if (dryRun !== false) args.push('--dry-run');
    } else if (action === 'generate_veo') {
      if (!cfg) {
        const err = new Error('Veo 영상 생성에는 특정 작품 ID가 필요합니다.');
        err.statusCode = 400;
        throw err;
      }
      scriptRel = 'scripts/generate_veo_clips.mjs';
      args = ['--book', cfg.id, '--source', 'photoreal'];
      if (dryRun !== false) args.push('--dry-run');
    } else if (action === 'youtube_dryrun' || action === 'youtube_upload') {
      if (!cfg) {
        const err = new Error('유튜브 업로드에는 특정 작품 ID가 필요합니다.');
        err.statusCode = 400;
        throw err;
      }
      const safePrivacy = ['private', 'unlisted', 'public'].includes(privacy) ? privacy : 'private';
      scriptRel = 'scripts/upload_youtube_private.mjs';
      args = [
        '--file', cfg.outPath,
        '--title', String(title || cfg.title || `${cfg.shortTitle} 스토리텔링 파일럿`),
        '--description', String(description || cfg.description || 'BookToVideo 자동화 파이프라인 검증 업로드'),
        '--privacy', safePrivacy,
      ];
      if (cfg.tagsCsv) args.push('--tags', cfg.tagsCsv);
      const bestSrtPath = await pickBestSrtPath(cfg);
      if (bestSrtPath) args.push('--srt', bestSrtPath);
      if (dryRun !== false) args.push('--dry-run');
    } else {
      const err = new Error(`지원하지 않는 작업입니다: ${action}`);
      err.statusCode = 400;
      throw err;
    }

    const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const candidateScript = path.join(resolvedRoot, scriptRel);
    const scriptPath = (await statSafe(candidateScript)) ? candidateScript : path.join(ROOT, scriptRel);
    const loadedEnv = await loadBookToVideoEnv(resolvedRoot, envOptions);
    const childEnv = { ...process.env, ...loadedEnv };

    const job = {
      id: jobId,
      command: `node ${scriptRel} ${args.join(' ')}`.trim(),
      status: 'running',
      logs: [],
      clients: new Set(),
      exitCode: null,
    };
    jobs.set(jobId, job);

    const pushEvent = (type, payload) => {
      const entry = { type, payload, ts: new Date().toISOString() };
      job.logs.push(entry);
      const data = `event: ${type}\ndata: ${JSON.stringify(entry)}\n\n`;
      for (const res of job.clients) {
        res.write(data);
      }
    };

    pushEvent('log', `$ ${job.command}`);
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: resolvedRoot,
      env: childEnv,
    });

    child.stdout.on('data', (chunk) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        if (line) pushEvent('log', line);
      }
    });
    child.stderr.on('data', (chunk) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        if (line) pushEvent('err', line);
      }
    });
    child.on('close', (code) => {
      job.status = code === 0 ? 'done' : 'failed';
      job.exitCode = code;
      pushEvent('done', { exitCode: code, status: job.status });
      for (const res of job.clients) res.end();
      job.clients.clear();
    });

    return job;
  }

  return http.createServer(async (req, res) => {
    const reqHost = req.headers.host || `${HOST}:${PORT}`;
    const url = new URL(req.url, `http://${reqHost}`);

    try {
      if (req.method === 'GET' && url.pathname === '/healthz') {
        return sendJson(res, 200, {
          ok: true,
          service: process.env.K_SERVICE || 'booktovideo-studio',
          cloudRun: IS_CLOUD_RUN,
        });
      }

      if (req.method === 'GET' && url.pathname === '/api/status') {
        return sendJson(res, 200, await getWorkspaceStatus());
      }

      if (req.method === 'GET' && url.pathname === '/api/books') {
        return sendJson(res, 200, await listBooksPayload());
      }

      if (req.method === 'POST' && url.pathname === '/api/books') {
        const body = await readJsonBody(req);
        const created = await addBook(body, resolvedRoot, {
          ...envOptions,
          overwrite: Boolean(body.overwrite),
        });
        return sendJson(res, 201, { ok: true, book: created });
      }

      if (req.method === 'POST' && url.pathname === '/api/run') {
        const body = await readJsonBody(req);
        const job = await startPipelineJob(body);
        return sendJson(res, 200, { jobId: job.id, command: job.command });
      }

      if (req.method === 'GET' && url.pathname.startsWith('/api/stream/')) {
        const jobId = url.pathname.replace('/api/stream/', '');
        const job = jobs.get(jobId);
        if (!job) return sendJson(res, 404, { error: 'Job not found' });

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        for (const entry of job.logs) {
          res.write(`event: ${entry.type}\ndata: ${JSON.stringify(entry)}\n\n`);
        }
        if (job.status !== 'running') {
          res.end();
        } else {
          job.clients.add(res);
          req.on('close', () => job.clients.delete(res));
        }
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/validate-srt') {
        const body = await readJsonBody(req);
        const result = validateSrtText(body.srt || '');
        let savedPath = null;
        if (body.save && result.valid && body.book) {
          const cfg = await getBook(body.book, resolvedRoot, envOptions);
          if (cfg) {
            const target = cfg.srtPath;
            await fs.mkdir(path.dirname(target), { recursive: true });
            await fs.writeFile(target, body.srt, 'utf8');
            savedPath = formatSavedPath(resolvedRoot, target);
          }
        }
        return sendJson(res, 200, { ...result, savedPath });
      }

      if (req.method === 'POST' && url.pathname === '/api/upload-raw') {
        const body = await readJsonBody(req);
        const safeName = path.basename(body.filename || '').replace(/[^\w.\-가-힣 ]/g, '_');
        if (!safeName || !/\.(pdf|jpe?g|png|webp)$/i.test(safeName)) {
          return sendJson(res, 400, { error: 'PDF 또는 이미지(JPG/PNG) 파일만 올릴 수 있습니다.' });
        }
        const { rawDir } = await resolveStoragePaths(resolvedRoot, envOptions);
        await fs.mkdir(rawDir, { recursive: true });
        const targetPath = path.join(rawDir, safeName);
        const buf = Buffer.from(body.base64 || '', 'base64');
        await fs.writeFile(targetPath, buf);
        return sendJson(res, 200, {
          ok: true,
          saved: formatSavedPath(resolvedRoot, targetPath),
          path: targetPath,
          rawDir,
          sizeKb: +(buf.length / 1024).toFixed(1),
        });
      }

      if (req.method === 'GET' && url.pathname === '/api/voices') {
        const liveReady = await hasGeminiKey(resolvedRoot, envOptions);
        return sendJson(res, 200, {
          ok: true,
          liveReady,
          voices: GEMINI_VOICE_PRESETS,
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/tts-preview') {
        const body = await readJsonBody(req);
        const text = String(body.text || '').trim();
        const voiceName = String(body.voiceName || 'Aoede').trim();
        const stylePrompt = String(body.stylePrompt || '').trim();

        if (!text) {
          return sendJson(res, 400, { error: '미리듣기할 문장이 비어 있습니다.', code: 'EMPTY_TEXT' });
        }
        if (text.length > 500) {
          return sendJson(res, 400, { error: '실시간 미리듣기는 500자 이하로 입력해 주세요.', code: 'TEXT_TOO_LONG' });
        }
        if (!VALID_GEMINI_VOICES.has(voiceName)) {
          return sendJson(res, 400, { error: `지원하지 않는 Gemini AI 보이스입니다: ${voiceName}`, code: 'INVALID_VOICE' });
        }

        const loadedEnv = await loadBookToVideoEnv(resolvedRoot, envOptions);
        const apiKey = String(loadedEnv.GEMINI_API_KEY || '').trim();
        if (!apiKey || apiKey === 'your_api_key_here') {
          return sendJson(res, 400, {
            error: 'GEMINI_API_KEY가 설정되어 있지 않아 내장된 Gemini AI 음성을 재생합니다.',
            code: 'NO_GEMINI_KEY',
          });
        }

        const model = loadedEnv.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';
        const wav = await synthesizeTts({ text, voiceName, stylePrompt, apiKey, model });
        res.writeHead(200, {
          'Content-Type': 'audio/wav',
          'Content-Length': String(wav.length),
          'Cache-Control': 'no-store',
        });
        return res.end(wav);
      }

      if (req.method === 'POST' && url.pathname === '/api/save-preferences') {
        const body = await readJsonBody(req);
        const cfg = await getBook(body.book || 'sonagi', resolvedRoot, envOptions);
        if (!cfg) {
          return sendJson(res, 400, { error: `알 수 없는 작품입니다: ${body.book}` });
        }
        const { finalDir } = await resolveStoragePaths(resolvedRoot, envOptions);
        await fs.mkdir(finalDir, { recursive: true });
        const prefsPath = path.join(finalDir, `${cfg.id}_studio_prefs.json`);
        const payload = {
          book: cfg.id,
          updatedAt: new Date().toISOString(),
          artStyle: body.artStyle || '',
          artNote: body.artNote || '',
          videoMood: body.videoMood || '',
          voiceMode: body.voiceMode || '',
          aiVoice: body.aiVoice || '',
          lengthMode: body.lengthMode || '',
          videoNote: body.videoNote || '',
          version: Number(body.version || 1),
        };
        await fs.writeFile(prefsPath, JSON.stringify(payload, null, 2), 'utf8');
        return sendJson(res, 200, {
          ok: true,
          saved: formatSavedPath(resolvedRoot, prefsPath),
          path: prefsPath,
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/upload-youtube') {
        const body = await readJsonBody(req);
        const cfg = await getBook(body.book || 'sonagi', resolvedRoot, envOptions);
        if (!cfg) {
          return sendJson(res, 400, { error: `알 수 없는 작품입니다: ${body.book}` });
        }
        const oauth = await getOAuthState();
        const hasMp4 = Boolean(await statSafe(cfg.outPath));
        const privacy = ['private', 'unlisted', 'public'].includes(body.privacy) ? body.privacy : 'private';

        if (!hasMp4) {
          return sendJson(res, 200, {
            ok: true,
            mode: 'simulated_ready',
            privacy,
            message: `아직 렌더링된 MP4(${formatSavedPath(resolvedRoot, cfg.outPath)})가 없어 업로드 설정만 저장했습니다. 영상 생성 후 자동 업로드됩니다.`,
          });
        }

        const job = await startPipelineJob({
          action: 'youtube_upload',
          book: cfg.id,
          title: body.title || cfg.title,
          description: body.description || cfg.description,
          privacy,
          dryRun: !oauth.ready,
        });
        return sendJson(res, 200, {
          ok: true,
          mode: oauth.ready ? 'live_upload' : 'dry_run',
          privacy,
          jobId: job.id,
          command: job.command,
        });
      }

      // Serve static files from web/ (with Range support for smooth <audio> seeking)
      const relPath = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
      const filePath = path.resolve(resolvedWebDir, relPath);
      if (filePath !== resolvedWebDir && !filePath.startsWith(resolvedWebDir + path.sep)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }

      const content = await fs.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const rangeHeader = req.headers.range;
      if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
        const [startStr, endStr] = rangeHeader.replace(/^bytes=/, '').split('-');
        const total = content.length;
        const start = startStr ? Number.parseInt(startStr, 10) : 0;
        const end = endStr ? Math.min(Number.parseInt(endStr, 10), total - 1) : total - 1;
        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` });
          return res.end();
        }
        const chunk = content.subarray(start, end + 1);
        res.writeHead(206, {
          'Content-Type': contentType,
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(chunk.length),
        });
        return res.end(chunk);
      }

      res.writeHead(200, {
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(content.length),
      });
      res.end(content);
    } catch (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404);
        res.end('Not Found');
      } else {
        const status = err.statusCode || 500;
        sendJson(res, status, { error: err.message, ...(err.code ? { code: err.code } : {}) });
      }
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createStudioServer();
  server.listen(PORT, HOST, async () => {
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : PORT;
    const drive = await getDriveSeparationInfo(ROOT).catch(() => null);
    console.log(`[BookToVideo Studio] 서버 실행 중: http://${HOST}:${actualPort}`);
    console.log(`[BookToVideo Studio] 프로젝트 루트: ${ROOT}`);
    if (drive) {
      console.log(`[BookToVideo Studio] RAW 폴더: ${drive.rawDir} (${drive.rawDirSource})`);
      console.log(`[BookToVideo Studio] FINAL 폴더: ${drive.finalDir} (${drive.finalDirSource})`);
      if (drive.gitInsideDriveWarning) {
        console.warn(`[BookToVideo Studio] 경고: ${drive.warningMessage}`);
      }
    }
  });
}
