import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ROOT, getMediaInfo } from './lib/media.mjs';
import { renderBookVideo } from './render_video.mjs';

const execFileAsync = promisify(execFile);

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function buildPresets() {
  const heungbuFullAudio = path.join(ROOT, '06_voice_and_bgm', 'heungbu_full_gemini_tts.wav');
  const heungbuShortAudio = path.join(ROOT, '06_voice_and_bgm', 'heungbu_gemini_tts.wav');
  const heungbuAudio = (await exists(heungbuFullAudio)) ? heungbuFullAudio : heungbuShortAudio;

  return {
    sonagi_yadam: {
      id: 'sonagi_yadam',
      title: '황순원 「소나기」 감성 야담 스토리텔링 | 수채화 12장면',
      overlayTitle: '황순원 · 소나기',
      description:
        '원작: 황순원 「소나기」\n본 영상은 원작을 요약·해설한 창작 스토리텔링 콘텐츠입니다.\n\n#소나기 #황순원 #한국문학 #야담 #수채화',
      tags: '소나기,황순원,한국문학,단편소설,스토리텔링,수채화',
      ocrFile: path.join(ROOT, '02_ocr_text', '01_소나기', 'full_book.txt'),
      scriptFile: path.join(ROOT, '03_scripts', 'sonagi_full_script.md'),
      imagesDir: path.join(ROOT, '04_assets', 'images', 'yadam_sonagi'),
      audioPath: path.join(ROOT, '06_voice_and_bgm', 'sonagi_full_gemini_tts.wav'),
      bgmPath: path.join(ROOT, '04_assets', 'audio', 'sonagi_ambient_rain_pad.wav'),
      ttsTarget: 'sonagi_full',
      srtTarget: 'sonagi_yadam',
      srtPath: path.join(ROOT, '07_subtitles', 'subtitles_sonagi_yadam.srt'),
      moodPreset: 'sonagi',
      outPath: path.join(ROOT, '08_final_video', 'sonagi_yadam_final.mp4'),
    },
    heungbu_yadam: {
      id: 'heungbu_yadam',
      title: '작가 미상 「흥부전」 야담 스타일 요약 | 전래동화 만화 10장면',
      overlayTitle: '전래동화 · 흥부전',
      description:
        '원전: 작가 미상 「흥부전」\n유쾌하고 따뜻한 스토리텔링으로 다시 만나는 우리 고전 야담!\n\n#흥부전 #놀부 #전래동화 #한국고전 #야담',
      tags: '흥부전,놀부,전래동화,한국고전,야담,만화',
      ocrFile: path.join(ROOT, '02_ocr_text', '02_흥부전', 'full_book.txt'),
      scriptFile: path.join(ROOT, '03_scripts', 'heungbu_full_script.md'),
      imagesDir: path.join(ROOT, '04_assets', 'images', 'yadam_heungbu'),
      audioPath: heungbuAudio,
      bgmPath: path.join(ROOT, '04_assets', 'audio', 'heungbu_ambient_folk_pad.wav'),
      ttsTarget: 'heungbu_full',
      srtTarget: 'heungbu_yadam',
      srtPath: path.join(ROOT, '07_subtitles', 'subtitles_heungbu_yadam.srt'),
      moodPreset: 'heungbu',
      outPath: path.join(ROOT, '08_final_video', 'heungbu_yadam_final.mp4'),
    },
    sonagi_drama: {
      id: 'sonagi_drama',
      title: '황순원 「소나기」 멀티보이스 드라마 | 소년·소녀 대화편',
      overlayTitle: '소나기 드라마',
      description:
        '원작: 황순원 「소나기」\n소년·소녀의 대화 중심으로 재구성한 창작 수채화 드라마입니다.\n\n#소나기 #황순원 #드라마 #수채화',
      tags: '소나기,황순원,드라마,멀티보이스,수채화',
      ocrFile: path.join(ROOT, '02_ocr_text', '01_소나기', 'full_book.txt'),
      scriptFile: path.join(ROOT, '03_scripts', 'sonagi_dialogue_script.md'),
      imagesDir: path.join(ROOT, '04_assets', 'images', 'yadam_sonagi'),
      audioPath: path.join(ROOT, '06_voice_and_bgm', 'sonagi_drama_full.wav'),
      bgmPath: path.join(ROOT, '04_assets', 'audio', 'sonagi_ambient_rain_pad.wav'),
      ttsTarget: null,
      srtTarget: 'sonagi_drama',
      srtPath: path.join(ROOT, '07_subtitles', 'subtitles_sonagi_drama.srt'),
      moodPreset: 'sonagi',
      outPath: path.join(ROOT, '08_final_video', 'sonagi_drama_full.mp4'),
    },
    sonagi: {
      id: 'sonagi',
      title: '황순원 「소나기」 3분 감성 요약·해설 | 수채화 스토리텔링',
      overlayTitle: '소나기',
      description: '원작: 황순원 「소나기」 (요약·해설)',
      tags: '소나기,황순원,한국문학',
      ocrFile: path.join(ROOT, '02_ocr_text', '01_소나기', 'full_book.txt'),
      scriptFile: path.join(ROOT, '03_scripts', 'sonagi_full_script.md'),
      imagesDir: path.join(ROOT, '05_export_for_edit', 'sonagi_pilot'),
      audioPath: path.join(ROOT, '06_voice_and_bgm', 'sonagi_full_gemini_tts.wav'),
      bgmPath: null,
      ttsTarget: 'sonagi_full',
      srtTarget: null,
      srtPath: path.join(ROOT, '07_subtitles', 'subtitles_sonagi_pilot.srt'),
      moodPreset: 'sonagi',
      outPath: path.join(ROOT, '08_final_video', 'sonagi_pilot.mp4'),
    },
    heungbu: {
      id: 'heungbu',
      title: '작가 미상 「흥부전」 3분 코믹 요약 | 한국 전래동화 만화풍',
      overlayTitle: '흥부전',
      description: '원전: 작가 미상 「흥부전」',
      tags: '흥부전,놀부,전래동화',
      ocrFile: path.join(ROOT, '02_ocr_text', '02_흥부전', 'full_book.txt'),
      scriptFile: path.join(ROOT, '03_scripts', 'heungbu_full_script.md'),
      imagesDir: path.join(ROOT, '05_export_for_edit', 'heungbu_pilot'),
      audioPath: path.join(ROOT, '06_voice_and_bgm', 'heungbu_gemini_tts.wav'),
      bgmPath: null,
      ttsTarget: 'heungbu',
      srtTarget: null,
      srtPath: path.join(ROOT, '07_subtitles', 'subtitles_heungbu_pilot.srt'),
      moodPreset: 'heungbu',
      outPath: path.join(ROOT, '08_final_video', 'heungbu_pilot.mp4'),
    },
  };
}

async function runPipeline(bookKey, opts = {}) {
  const presets = await buildPresets();
  const cfg = presets[bookKey];
  if (!cfg) throw new Error(`알 수 없는 작품: ${bookKey} (가능: ${Object.keys(presets).join(', ')})`);

  const report = {
    book: cfg.id,
    startedAt: new Date().toISOString(),
    stages: {},
  };

  console.log(`\n========== [BookToVideo 통합 파이프라인: ${cfg.id}] ==========`);

  // 1. OCR check
  const ocrOk = await exists(cfg.ocrFile);
  if (!ocrOk) throw new Error(`OCR 파일이 없습니다: ${cfg.ocrFile}`);
  const ocrStat = await fs.stat(cfg.ocrFile);
  report.stages.ocr = { ok: true, file: cfg.ocrFile, sizeBytes: ocrStat.size };
  console.log(`[1/7 OCR] OK (${(ocrStat.size / 1024).toFixed(1)} KB)`);

  // 2. Script check
  const scriptOk = await exists(cfg.scriptFile);
  if (!scriptOk) throw new Error(`대본 파일이 없습니다: ${cfg.scriptFile}`);
  report.stages.script = { ok: true, file: cfg.scriptFile };
  console.log(`[2/7 대본] OK (${path.basename(cfg.scriptFile)})`);

  // 3. Ambient BGM ensure
  if (cfg.bgmPath) {
    if (!(await exists(cfg.bgmPath))) {
      console.log(`[3/7 BGM] 합성 중...`);
      await execFileAsync('node', [path.join(ROOT, 'scripts', 'generate_ambient_bgm.mjs')], {
        maxBuffer: 10 * 1024 * 1024,
      });
    } else {
      console.log(`[3/7 BGM] 캐시 재사용: ${path.basename(cfg.bgmPath)}`);
    }
    report.stages.bgm = { ok: await exists(cfg.bgmPath), file: cfg.bgmPath };
  } else {
    report.stages.bgm = { ok: true, skipped: true };
    console.log(`[3/7 BGM] 건너뜀`);
  }

  // 4. Audio check / Gemini TTS
  if (opts.regenAudio || !(await exists(cfg.audioPath))) {
    if (!cfg.ttsTarget) {
      throw new Error(`음성 파일이 없습니다: ${cfg.audioPath} (먼저 generate_sonagi_drama_audio.mjs 실행)`);
    }
    console.log(`[4/7 음성] Gemini TTS 실행 (${cfg.ttsTarget})...`);
    await execFileAsync('node', [path.join(ROOT, 'scripts', 'generate_tts_gemini.mjs'), cfg.ttsTarget], {
      maxBuffer: 10 * 1024 * 1024,
    });
  } else {
    console.log(`[4/7 음성] 재사용: ${path.basename(cfg.audioPath)}`);
  }
  const audioInfo = await getMediaInfo(cfg.audioPath);
  report.stages.audio = { ok: audioInfo.hasAudio && audioInfo.durationSec > 1, file: cfg.audioPath, ...audioInfo };

  // 5. Synced SRT build
  if (cfg.srtTarget) {
    console.log(`[5/7 자막] 오디오 길이 기준 SRT 자동 싱크 (${cfg.srtTarget})...`);
    const { stdout: srtOut } = await execFileAsync(
      'node',
      [path.join(ROOT, 'scripts', 'build_synced_srt.mjs'), cfg.srtTarget],
      { maxBuffer: 4 * 1024 * 1024 }
    );
    console.log(`  ${srtOut.trim()}`);
  }
  const srtOk = await exists(cfg.srtPath);
  report.stages.srt = { ok: srtOk, file: cfg.srtPath };

  // 6. Chunked/cached FFmpeg render
  console.log(`[6/7 렌더링] 청크 캐시 FFmpeg 시작...`);
  const renderInfo = await renderBookVideo({
    book: cfg.id,
    imagesDir: cfg.imagesDir,
    audioPath: cfg.audioPath,
    srtPath: srtOk ? cfg.srtPath : null,
    bgmPath: cfg.bgmPath,
    titleText: cfg.overlayTitle,
    moodPreset: cfg.moodPreset,
    outPath: cfg.outPath,
  });

  // Strict FFprobe QA gate
  const outInfo = await getMediaInfo(cfg.outPath);
  const durDiff = Math.abs(outInfo.durationSec - audioInfo.durationSec);
  const qaPass =
    outInfo.hasVideo &&
    outInfo.hasAudio &&
    outInfo.width === 1280 &&
    outInfo.height === 720 &&
    outInfo.sizeBytes > 500_000 &&
    durDiff <= 3.0;

  report.stages.render = { ok: qaPass, ...renderInfo, ffprobe: outInfo, durDiffSec: Number(durDiff.toFixed(2)) };
  if (!qaPass) {
    throw new Error(
      `QA 실패: hasV=${outInfo.hasVideo}, hasA=${outInfo.hasAudio}, ${outInfo.width}x${outInfo.height}, ` +
      `size=${outInfo.sizeBytes}, durDiff=${durDiff.toFixed(2)}s`
    );
  }
  console.log(
    `[6/7 QA] PASS (${(outInfo.sizeBytes / 1024 / 1024).toFixed(2)} MB, ${outInfo.durationSec.toFixed(1)}s, ` +
    `${outInfo.width}x${outInfo.height}, ${outInfo.videoCodec}/${outInfo.audioCodec}, durDiff=${durDiff.toFixed(2)}s)`
  );

  // 7. YouTube Upload (dry-run unless both client secret & token exist)
  const ytDir = path.join(process.env.USERPROFILE || os.homedir(), '.booktovideo');
  const hasSecret = await exists(path.join(ytDir, 'youtube_client_secret.json'));
  const hasToken = await exists(path.join(ytDir, 'youtube_token.json'));
  const dryRun = opts.forceDryRun || !(hasSecret && hasToken);

  const uploadArgs = [
    path.join(ROOT, 'scripts', 'upload_youtube_private.mjs'),
    '--file', cfg.outPath,
    '--title', cfg.title,
    '--description', cfg.description,
    '--tags', cfg.tags,
    '--privacy', 'private',
  ];
  if (srtOk) uploadArgs.push('--srt', cfg.srtPath);
  if (dryRun) uploadArgs.push('--dry-run');

  console.log(`[7/7 유튜브] 모드: ${dryRun ? 'DRY-RUN (OAuth 인증 전 안전 검증)' : 'PRIVATE 업로드'}`);
  const { stdout: upOut } = await execFileAsync('node', uploadArgs, { maxBuffer: 10 * 1024 * 1024 });
  console.log(upOut.trim());
  report.stages.upload = { ok: true, dryRun, mode: dryRun ? 'dry-run' : 'private' };

  report.finishedAt = new Date().toISOString();
  const reportPath = path.join(ROOT, '08_final_video', `${cfg.id}_pipeline_report.json`);
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`========== [완료! 리포트: ${reportPath}] ==========\n`);
  return report;
}

async function main() {
  const args = process.argv.slice(2);
  const target = args.find((a) => !a.startsWith('--')) || 'sonagi_yadam';
  const regenAudio = args.includes('--regen-audio');
  const forceDryRun = args.includes('--dry-run');

  if (target === 'all') {
    await runPipeline('sonagi_yadam', { regenAudio, forceDryRun });
    await runPipeline('heungbu_yadam', { regenAudio, forceDryRun });
  } else {
    await runPipeline(target, { regenAudio, forceDryRun });
  }
}

main().catch((err) => {
  console.error('[Pipeline] 오류:', err.message);
  process.exit(1);
});
