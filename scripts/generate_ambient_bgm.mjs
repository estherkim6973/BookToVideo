import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ROOT, resolveFfmpeg } from './lib/media.mjs';

const execFileAsync = promisify(execFile);
const AUDIO_DIR = path.join(ROOT, '04_assets', 'audio');

async function existsLarge(filePath, minBytes = 100_000) {
  try {
    const st = await fs.stat(filePath);
    return st.size >= minBytes;
  } catch {
    return false;
  }
}

async function synthesizeSonagiRainPad(ffmpeg, outPath, durationSec = 240) {
  // Soft filtered pink-noise rain + warm subtle harmonic pad (copyright-free)
  const filter = [
    `[0:a]highpass=f=220,lowpass=f=3200,volume=0.32,afade=t=in:st=0:d=2.5,afade=t=out:st=${durationSec - 3.0}:d=3.0[rain]`,
    `[1:a]lowpass=f=900,volume=0.14,afade=t=in:st=0:d=3.0,afade=t=out:st=${durationSec - 3.5}:d=3.5[pad]`,
    `[rain][pad]amix=inputs=2:duration=first:normalize=0,volume=0.85[out]`,
  ].join(';');

  const padExpr =
    `0.35*sin(2*PI*220*t)+0.22*sin(2*PI*261.63*t)+0.20*sin(2*PI*329.63*t)+0.12*sin(2*PI*392.00*t)`;

  const args = [
    '-y',
    '-f', 'lavfi', '-t', String(durationSec), '-i', 'anoisesrc=color=pink:amplitude=0.55:sample_rate=44100',
    '-f', 'lavfi', '-t', String(durationSec), '-i', `aevalsrc='${padExpr}':s=44100:c=mono`,
    '-filter_complex', filter,
    '-map', '[out]',
    '-ac', '1',
    '-ar', '44100',
    '-c:a', 'pcm_s16le',
    '-threads', '2',
    outPath,
  ];

  await execFileAsync(ffmpeg, args, { maxBuffer: 10 * 1024 * 1024 });
}

async function synthesizeHeungbuFolkPad(ffmpeg, outPath, durationSec = 240) {
  // Light warm breeze + gentle Korean pentatonic harmonic pad (G-A-B-D-E) with subtle echo
  const filter = [
    `[0:a]highpass=f=180,lowpass=f=1600,volume=0.16,afade=t=in:st=0:d=2.0,afade=t=out:st=${durationSec - 3.0}:d=3.0[breeze]`,
    `[1:a]lowpass=f=1400,aecho=0.6:0.5:380:0.28,volume=0.20,afade=t=in:st=0:d=2.0,afade=t=out:st=${durationSec - 3.0}:d=3.0[folk]`,
    `[breeze][folk]amix=inputs=2:duration=first:normalize=0,volume=0.9[out]`,
  ].join(';');

  // Softly undulating Korean pentatonic chords (G3, A3, B3, D4, E4)
  const folkExpr =
    `0.30*sin(2*PI*196.00*t)*(0.6+0.4*sin(2*PI*0.18*t))+` +
    `0.24*sin(2*PI*246.94*t)*(0.5+0.5*sin(2*PI*0.13*t))+` +
    `0.22*sin(2*PI*293.66*t)*(0.5+0.5*sin(2*PI*0.21*t))+` +
    `0.16*sin(2*PI*329.63*t)*(0.4+0.6*sin(2*PI*0.09*t))+` +
    `0.14*sin(2*PI*440.00*t)*pow(max(0,sin(2*PI*0.35*t)),6)`;

  const args = [
    '-y',
    '-f', 'lavfi', '-t', String(durationSec), '-i', 'anoisesrc=color=pink:amplitude=0.35:sample_rate=44100',
    '-f', 'lavfi', '-t', String(durationSec), '-i', `aevalsrc='${folkExpr}':s=44100:c=mono`,
    '-filter_complex', filter,
    '-map', '[out]',
    '-ac', '1',
    '-ar', '44100',
    '-c:a', 'pcm_s16le',
    '-threads', '2',
    outPath,
  ];

  await execFileAsync(ffmpeg, args, { maxBuffer: 10 * 1024 * 1024 });
}

async function main() {
  const force = process.argv.includes('--force');
  const ffmpeg = resolveFfmpeg();
  await fs.access(ffmpeg);
  await fs.mkdir(AUDIO_DIR, { recursive: true });

  const sonagiPath = path.join(AUDIO_DIR, 'sonagi_ambient_rain_pad.wav');
  const heungbuPath = path.join(AUDIO_DIR, 'heungbu_ambient_folk_pad.wav');

  if (!force && (await existsLarge(sonagiPath))) {
    console.log(`[BGM] 캐시 재사용: ${sonagiPath}`);
  } else {
    console.log('[BGM] 소나기 잔잔한 빗소리+패드 합성 중 (240s)...');
    await synthesizeSonagiRainPad(ffmpeg, sonagiPath, 240);
    console.log(`[BGM] 생성 완료: ${sonagiPath} (${((await fs.stat(sonagiPath)).size / 1024 / 1024).toFixed(2)} MB)`);
  }

  if (!force && (await existsLarge(heungbuPath))) {
    console.log(`[BGM] 캐시 재사용: ${heungbuPath}`);
  } else {
    console.log('[BGM] 흥부전 따뜻한 국악풍 5음계 패드 합성 중 (240s)...');
    await synthesizeHeungbuFolkPad(ffmpeg, heungbuPath, 240);
    console.log(`[BGM] 생성 완료: ${heungbuPath} (${((await fs.stat(heungbuPath)).size / 1024 / 1024).toFixed(2)} MB)`);
  }
}

main().catch((err) => {
  console.error('[BGM] 오류:', err.message);
  process.exit(1);
});
