import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ROOT, loadEnv } from './lib/env.mjs';
import { resolveFfmpeg, resolveFfprobe } from './lib/media.mjs';

const execFileAsync = promisify(execFile);

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function countFiles(dirPath, extRegex = null) {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    return entries.filter((e) => e.isFile() && (!extRegex || extRegex.test(e.name))).length;
  } catch {
    return 0;
  }
}

async function dirSizeBytes(dirPath) {
  let total = 0;
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dirPath, e.name);
      if (e.isDirectory()) total += await dirSizeBytes(full);
      else if (e.isFile()) total += (await fs.stat(full)).size;
    }
  } catch {
    return 0;
  }
  return total;
}

async function getBinaryVersion(binPath) {
  try {
    const { stdout } = await execFileAsync(binPath, ['-version'], { timeout: 5000 });
    return (stdout.split(/\r?\n/)[0] || '').trim();
  } catch {
    return null;
  }
}

async function main() {
  const start = Date.now();
  await loadEnv();

  const totalRamGB = (os.totalmem() / 1024 ** 3).toFixed(2);
  const freeRamGB = (os.freemem() / 1024 ** 3).toFixed(2);
  const ffmpegPath = resolveFfmpeg();
  const ffprobePath = resolveFfprobe();
  const ffmpegVer = (await exists(ffmpegPath)) ? await getBinaryVersion(ffmpegPath) : null;
  const ffprobeVer = (await exists(ffprobePath)) ? await getBinaryVersion(ffprobePath) : null;

  const envPath = path.join(process.env.USERPROFILE || os.homedir(), '.booktovideo.env');
  const ytDir = path.join(process.env.USERPROFILE || os.homedir(), '.booktovideo');
  const ytSecret = await exists(path.join(ytDir, 'youtube_client_secret.json'));
  const ytToken = await exists(path.join(ytDir, 'youtube_token.json'));

  const sonagiOcrPages = await countFiles(path.join(ROOT, '02_ocr_text', '01_소나기', 'pages'), /\.txt$/i);
  const heungbuOcrPages = await countFiles(path.join(ROOT, '02_ocr_text', '02_흥부전', 'pages'), /\.txt$/i);
  const imgRootCount = await countFiles(path.join(ROOT, '04_assets', 'images'), /\.(jpe?g|png|webp)$/i);
  const yadamSonagiCount = await countFiles(path.join(ROOT, '04_assets', 'images', 'yadam_sonagi'), /\.(jpe?g|png|webp)$/i);
  const yadamHeungbuCount = await countFiles(path.join(ROOT, '04_assets', 'images', 'yadam_heungbu'), /\.(jpe?g|png|webp)$/i);
  const bgmCount = await countFiles(path.join(ROOT, '04_assets', 'audio'), /\.(wav|mp3|m4a)$/i);
  const voiceCount = await countFiles(path.join(ROOT, '06_voice_and_bgm'), /\.(wav|mp3|m4a)$/i);
  const srtCount = await countFiles(path.join(ROOT, '07_subtitles'), /\.srt$/i);
  const mp4Count = await countFiles(path.join(ROOT, '08_final_video'), /\.mp4$/i);
  const cacheMB = ((await dirSizeBytes(path.join(ROOT, 'tools', '.cache'))) / 1024 / 1024).toFixed(2);

  let gitDirtyCount = -1;
  try {
    const { stdout } = await execFileAsync('git', ['status', '--short'], { cwd: ROOT, timeout: 5000 });
    gitDirtyCount = stdout.trim() ? stdout.trim().split(/\r?\n/).length : 0;
  } catch {
    gitDirtyCount = -1;
  }

  console.log('=== BookToVideo Workspace Doctor ===');
  console.log(`Node.js:          ${process.version}`);
  console.log(`Memory (RAM):     ${freeRamGB} GB free / ${totalRamGB} GB total ${Number(freeRamGB) < 1.0 ? '[LOW]' : '[OK]'}`);
  console.log(`FFmpeg:           ${ffmpegVer ? '[OK] ' + ffmpegVer.split(' Copyright')[0] : '[MISSING]'}`);
  console.log(`FFprobe:          ${ffprobeVer ? '[OK] ' + ffprobeVer.split(' Copyright')[0] : '[MISSING]'}`);
  console.log(`Env file:         ${(await exists(envPath)) ? '[OK] ~/.booktovideo.env' : '[MISSING]'}`);
  console.log(`GEMINI_API_KEY:   ${process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'your_api_key_here' ? '[SET]' : '[NOT SET]'}`);
  console.log(`FAL_KEY:          ${process.env.FAL_KEY ? '[SET]' : '[NOT SET]'}`);
  console.log(`YouTube OAuth:    secret=${ytSecret ? 'yes' : 'no'}, token=${ytToken ? 'yes' : 'no'}`);
  console.log(`OCR pages:        01_소나기=${sonagiOcrPages}, 02_흥부전=${heungbuOcrPages}`);
  console.log(`Images:           root=${imgRootCount}, yadam_sonagi=${yadamSonagiCount}, yadam_heungbu=${yadamHeungbuCount}`);
  console.log(`Audio/BGM:        voice_files=${voiceCount}, bgm_files=${bgmCount}`);
  console.log(`Outputs:          srt=${srtCount}, final_mp4=${mp4Count}`);
  console.log(`Scene Cache:      ${cacheMB} MB (tools/.cache)`);
  console.log(`Git status:       ${gitDirtyCount === -1 ? 'unavailable' : `${gitDirtyCount} changed path(s)`}`);
  console.log(`Diagnostic time:  ${Date.now() - start} ms`);
}

main().catch((err) => {
  console.error('[doctor] Error:', err.message);
  process.exit(1);
});
