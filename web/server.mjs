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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WEB_DIR = __dirname;
const PORT = Number(process.env.PORT || 3456);
const HOST = process.env.HOST || '127.0.0.1';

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
  '.srt': 'text/plain; charset=utf-8',
};

const WORK_PRESETS = {
  sonagi: {
    id: 'sonagi',
    title: '「소나기」',
    ocrFile: path.join(ROOT, '02_ocr_text', '01_소나기', 'full_book.txt'),
    ocrPagesDir: path.join(ROOT, '02_ocr_text', '01_소나기', 'pages'),
    scriptFile: path.join(ROOT, '03_scripts', 'sonagi_full_script.md'),
    imagesDir: path.join(ROOT, '05_export_for_edit', 'sonagi_pilot'),
    audioPath: path.join(ROOT, '06_voice_and_bgm', 'sonagi_full_gemini_tts.wav'),
    srtPath: path.join(ROOT, '07_subtitles', 'subtitles_sonagi_pilot.srt'),
    outPath: path.join(ROOT, '08_final_video', 'sonagi_pilot.mp4'),
    reportPath: path.join(ROOT, '08_final_video', 'sonagi_pipeline_report.json'),
  },
  heungbu: {
    id: 'heungbu',
    title: '「흥부전」',
    ocrFile: path.join(ROOT, '02_ocr_text', '02_흥부전', 'full_book.txt'),
    ocrPagesDir: path.join(ROOT, '02_ocr_text', '02_흥부전', 'pages'),
    scriptFile: path.join(ROOT, '03_scripts', 'heungbu_full_script.md'),
    imagesDir: path.join(ROOT, '05_export_for_edit', 'heungbu_pilot'),
    audioPath: path.join(ROOT, '06_voice_and_bgm', 'heungbu_gemini_tts.wav'),
    srtPath: path.join(ROOT, '07_subtitles', 'subtitles_heungbu_pilot.srt'),
    outPath: path.join(ROOT, '08_final_video', 'heungbu_pilot.mp4'),
    reportPath: path.join(ROOT, '08_final_video', 'heungbu_pipeline_report.json'),
  },
};

// Active jobs registry for SSE streaming
const jobs = new Map();

async function statSafe(p) {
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

async function hasGeminiKey() {
  if (process.env.GEMINI_API_KEY) return true;
  const candidates = [
    path.join(process.env.USERPROFILE || os.homedir(), '.booktovideo.env'),
    path.join(ROOT, '.env'),
  ];
  for (const p of candidates) {
    try {
      const raw = await fs.readFile(p, 'utf8');
      if (/^\s*GEMINI_API_KEY\s*=\s*\S+/m.test(raw)) return true;
    } catch {}
  }
  return false;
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

async function getWorkspaceStatus() {
  const home = process.env.USERPROFILE || os.homedir();
  const [geminiOk, ytCredStat, ffmpegWinStat, rawCount] = await Promise.all([
    hasGeminiKey(),
    statSafe(path.join(home, '.booktovideo', 'youtube_client_secret.json')),
    statSafe(path.join(ROOT, 'tools', 'ffmpeg', 'ffmpeg.exe')),
    countFiles(path.join(ROOT, '01_raw_photos'), /\.(pdf|jpe?g|png)$/i),
  ]);

  const works = {};
  for (const [key, cfg] of Object.entries(WORK_PRESETS)) {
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

    works[key] = {
      id: key,
      title: cfg.title,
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

  return {
    mode: 'live',
    root: ROOT,
    checkedAt: new Date().toISOString(),
    environment: {
      nodeVersion: process.version,
      platform: process.platform,
      geminiApiKey: geminiOk,
      youtubeOAuth: Boolean(ytCredStat),
      ffmpegPortable: Boolean(ffmpegWinStat),
      rawPhotosCount: rawCount,
    },
    works,
  };
}

function startPipelineJob({ action, book, regenAudio, dryRun }) {
  const safeBook = ['sonagi', 'heungbu', 'all'].includes(book) ? book : 'sonagi';
  let scriptRel = 'scripts/run_pipeline.mjs';
  let args = [safeBook];

  if (action === 'run_pipeline') {
    scriptRel = 'scripts/run_pipeline.mjs';
    args = [safeBook];
    if (regenAudio) args.push('--regen-audio');
    if (dryRun !== false) args.push('--dry-run');
  } else if (action === 'tts_single') {
    scriptRel = 'scripts/generate_tts_gemini.mjs';
    args = [safeBook === 'heungbu' ? 'heungbu' : 'sonagi_full'];
  } else if (action === 'tts_multivoice') {
    scriptRel = 'scripts/generate_multivoice_gemini.mjs';
    args = [];
  } else if (action === 'youtube_dryrun') {
    const cfg = WORK_PRESETS[safeBook === 'heungbu' ? 'heungbu' : 'sonagi'];
    scriptRel = 'scripts/upload_youtube_private.mjs';
    args = [
      '--file', cfg.outPath,
      '--title', `${cfg.title} 스토리텔링 파일럿`,
      '--description', 'BookToVideo 자동화 파이프라인 검증 업로드',
      '--privacy', 'private',
      '--dry-run',
    ];
  } else {
    throw new Error(`지원하지 않는 작업입니다: ${action}`);
  }

  const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const scriptPath = path.join(ROOT, scriptRel);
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
    cwd: ROOT,
    env: process.env,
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

async function readJsonBody(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 30 * 1024 * 1024) throw new Error('Payload too large');
  }
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);

  try {
    if (req.method === 'GET' && url.pathname === '/api/status') {
      return sendJson(res, 200, await getWorkspaceStatus());
    }

    if (req.method === 'POST' && url.pathname === '/api/run') {
      const body = await readJsonBody(req);
      const job = startPipelineJob(body);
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
      if (body.save && result.valid && WORK_PRESETS[body.book]) {
        const target = WORK_PRESETS[body.book].srtPath;
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, body.srt, 'utf8');
        savedPath = path.relative(ROOT, target);
      }
      return sendJson(res, 200, { ...result, savedPath });
    }

    if (req.method === 'POST' && url.pathname === '/api/upload-raw') {
      const body = await readJsonBody(req);
      const safeName = path.basename(body.filename || '').replace(/[^\w.\-가-힣 ]/g, '_');
      if (!safeName || !/\.(pdf|jpe?g|png|webp)$/i.test(safeName)) {
        return sendJson(res, 400, { error: 'PDF 또는 이미지(JPG/PNG) 파일만 올릴 수 있습니다.' });
      }
      const rawDir = path.join(ROOT, '01_raw_photos');
      await fs.mkdir(rawDir, { recursive: true });
      const buf = Buffer.from(body.base64 || '', 'base64');
      await fs.writeFile(path.join(rawDir, safeName), buf);
      return sendJson(res, 200, { ok: true, saved: `01_raw_photos/${safeName}`, sizeKb: +(buf.length / 1024).toFixed(1) });
    }

    if (req.method === 'POST' && url.pathname === '/api/save-preferences') {
      const body = await readJsonBody(req);
      const book = WORK_PRESETS[body.book] ? body.book : 'sonagi';
      const outDir = path.join(ROOT, '08_final_video');
      await fs.mkdir(outDir, { recursive: true });
      const prefsPath = path.join(outDir, `${book}_studio_prefs.json`);
      const payload = {
        book,
        updatedAt: new Date().toISOString(),
        artStyle: body.artStyle || '',
        artNote: body.artNote || '',
        videoMood: body.videoMood || '',
        voiceMode: body.voiceMode || '',
        lengthMode: body.lengthMode || '',
        videoNote: body.videoNote || '',
        version: Number(body.version || 1),
      };
      await fs.writeFile(prefsPath, JSON.stringify(payload, null, 2), 'utf8');
      return sendJson(res, 200, { ok: true, saved: path.relative(ROOT, prefsPath) });
    }

    if (req.method === 'POST' && url.pathname === '/api/upload-youtube') {
      const body = await readJsonBody(req);
      const book = WORK_PRESETS[body.book] ? body.book : 'sonagi';
      const cfg = WORK_PRESETS[book];
      const home = process.env.USERPROFILE || os.homedir();
      const hasOAuth = Boolean(await statSafe(path.join(home, '.booktovideo', 'youtube_client_secret.json')));
      const hasMp4 = Boolean(await statSafe(cfg.outPath));
      const privacy = ['private', 'unlisted', 'public'].includes(body.privacy) ? body.privacy : 'private';

      if (!hasMp4) {
        return sendJson(res, 200, {
          ok: true,
          mode: 'simulated_ready',
          privacy,
          message: `아직 렌더링된 MP4(${path.relative(ROOT, cfg.outPath)})가 없어 업로드 설정만 저장했습니다. 영상 생성 후 자동 업로드됩니다.`,
        });
      }

      const job = startPipelineJob({
        action: 'youtube_dryrun',
        book,
        dryRun: !hasOAuth,
      });
      return sendJson(res, 200, {
        ok: true,
        mode: hasOAuth ? 'live_upload' : 'dry_run',
        privacy,
        jobId: job.id,
        command: job.command,
      });
    }

    // Serve static files from web/
    const relPath = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    const filePath = path.resolve(WEB_DIR, relPath);
    if (!filePath.startsWith(WEB_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }

    const content = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  } catch (err) {
    if (err.code === 'ENOENT') {
      res.writeHead(404);
      res.end('Not Found');
    } else {
      sendJson(res, 500, { error: err.message });
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[BookToVideo Studio] 서버 실행 중: http://${HOST}:${PORT}`);
  console.log(`[BookToVideo Studio] 프로젝트 루트: ${ROOT}`);
});
