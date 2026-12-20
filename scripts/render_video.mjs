import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function resolveBinary(name) {
  return path.join(ROOT, 'tools', 'ffmpeg', `${name}.exe`);
}

async function getAudioDurationSeconds(ffprobePath, audioPath) {
  const { stdout } = await execFileAsync(ffprobePath, [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    audioPath,
  ]);
  const dur = parseFloat(stdout.trim());
  if (!Number.isFinite(dur) || dur <= 0) {
    throw new Error(`유효한 오디오 길이를 읽지 못했습니다: ${audioPath}`);
  }
  return dur;
}

function escapeFilterPath(p) {
  // FFmpeg Windows filter path escaping: backslashes -> forward slashes, escape colon
  return p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

async function renderBookVideo({ book, imagesDir, audioPath, srtPath, outPath }) {
  const ffmpeg = resolveBinary('ffmpeg');
  const ffprobe = resolveBinary('ffprobe');

  await fs.access(ffmpeg);
  await fs.access(ffprobe);
  await fs.access(audioPath);

  const entries = await fs.readdir(imagesDir);
  const images = entries
    .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    .map((f) => path.join(imagesDir, f));

  if (images.length === 0) {
    throw new Error(`이미지 폴더에 파일이 없습니다: ${imagesDir}`);
  }

  const audioDur = await getAudioDurationSeconds(ffprobe, audioPath);
  const totalDur = audioDur + 1.5; // slight outro tail
  const perImageDur = totalDur / images.length;
  const fps = 24;
  const width = 1280;
  const height = 720; // crisp 720p HD for fast low-RAM rendering on i5-7200U / 8GB RAM

  console.log(`[Render] 작품: ${book}`);
  console.log(`[Render] 이미지 ${images.length}장 × ${perImageDur.toFixed(2)}초 = 총 ${totalDur.toFixed(2)}초 (오디오 ${audioDur.toFixed(2)}초)`);

  // Build FFmpeg inputs
  const args = ['-y'];
  for (const img of images) {
    args.push('-loop', '1', '-t', perImageDur.toFixed(3), '-i', img);
  }
  args.push('-i', audioPath);

  // Build filter_complex with gentle Ken Burns zoom alternating in/out per scene
  const filterParts = [];
  for (let i = 0; i < images.length; i++) {
    const frames = Math.max(1, Math.round(perImageDur * fps));
    const zoomExpr =
      i % 2 === 0
        ? `min(zoom+0.0005,1.08)`
        : `if(lte(zoom,1.0),1.08,max(1.001,zoom-0.0005))`;
    filterParts.push(
      `[${i}:v]scale=${width * 2}:${height * 2}:force_original_aspect_ratio=increase,` +
      `crop=${width * 2}:${height * 2},` +
      `zoompan=z='${zoomExpr}':d=${frames}:s=${width}x${height}:fps=${fps}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)',` +
      `setsar=1,fade=t=in:st=0:d=0.6,fade=t=out:st=${Math.max(0, perImageDur - 0.6).toFixed(2)}:d=0.6[v${i}]`
    );
  }

  const concatInputs = images.map((_, i) => `[v${i}]`).join('');
  filterParts.push(`${concatInputs}concat=n=${images.length}:v=1:a=0[vcat]`);

  let finalVideoLabel = 'vcat';
  if (srtPath) {
    try {
      await fs.access(srtPath);
      const escSrt = escapeFilterPath(srtPath);
      // Use Malgun Gothic (built into Windows Korean) so Hangul renders cleanly
      filterParts.push(
        `[vcat]subtitles='${escSrt}':force_style='FontName=Malgun Gothic,FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Shadow=1,MarginV=36'[vsub]`
      );
      finalVideoLabel = 'vsub';
    } catch {
      console.warn(`[Render] 자막 파일 없음(건너뜀): ${srtPath}`);
    }
  }

  await fs.mkdir(path.dirname(outPath), { recursive: true });

  args.push(
    '-filter_complex', filterParts.join(';'),
    '-map', `[${finalVideoLabel}]`,
    '-map', `${images.length}:a`,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '23',
    '-pix_fmt', 'yuv420p',
    '-threads', '2',
    '-c:a', 'aac',
    '-b:a', '160k',
    '-shortest',
    '-movflags', '+faststart',
    outPath
  );

  console.log(`[Render] FFmpeg 렌더링 시작 -> ${outPath}`);
  await execFileAsync(ffmpeg, args, { maxBuffer: 20 * 1024 * 1024 });

  const stat = await fs.stat(outPath);
  const finalDur = await getAudioDurationSeconds(ffprobe, outPath);
  console.log(`[Render] 완료! ${(stat.size / 1024 / 1024).toFixed(2)} MB, ${finalDur.toFixed(1)}초 -> ${outPath}`);
  return { outPath, sizeBytes: stat.size, durationSec: finalDur, width, height, imagesUsed: images.length };
}

async function main() {
  const book = process.argv[2] || 'sonagi';
  if (book === 'sonagi') {
    await renderBookVideo({
      book: 'sonagi',
      imagesDir: path.join(ROOT, '05_export_for_edit', 'sonagi_pilot'),
      audioPath: path.join(ROOT, '06_voice_and_bgm', 'sonagi_full_gemini_tts.wav'),
      srtPath: path.join(ROOT, '07_subtitles', 'subtitles_sonagi_pilot.srt'),
      outPath: path.join(ROOT, '08_final_video', 'sonagi_pilot.mp4'),
    });
  } else if (book === 'heungbu') {
    await renderBookVideo({
      book: 'heungbu',
      imagesDir: path.join(ROOT, '05_export_for_edit', 'heungbu_pilot'),
      audioPath: path.join(ROOT, '06_voice_and_bgm', 'heungbu_gemini_tts.wav'),
      srtPath: path.join(ROOT, '07_subtitles', 'subtitles_heungbu_pilot.srt'),
      outPath: path.join(ROOT, '08_final_video', 'heungbu_pilot.mp4'),
    });
  } else {
    console.log('사용법: node scripts/render_video.mjs [sonagi|heungbu]');
    process.exit(1);
  }
}

export { renderBookVideo };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[Render] 오류:', err.message);
    process.exit(1);
  });
}
