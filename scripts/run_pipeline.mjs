import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { renderBookVideo } from './render_video.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const PRESETS = {
  sonagi: {
    id: 'sonagi',
    title: '황순원 「소나기」 3분 감성 요약·해설 | 수채화 스토리텔링',
    description:
      '원작: 황순원 「소나기」\n본 영상은 원작을 그대로 낭독하지 않고 감성적으로 요약·해설한 창작 스토리텔링 콘텐츠입니다.\n\n#소나기 #황순원 #한국문학 #북리뷰 #오디오북',
    tags: '소나기,황순원,한국문학,단편소설,스토리텔링,수채화',
    ocrFile: path.join(ROOT, '02_ocr_text', '01_소나기', 'full_book.txt'),
    scriptFile: path.join(ROOT, '03_scripts', 'sonagi_full_script.md'),
    imagesDir: path.join(ROOT, '05_export_for_edit', 'sonagi_pilot'),
    audioPath: path.join(ROOT, '06_voice_and_bgm', 'sonagi_full_gemini_tts.wav'),
    ttsTarget: 'sonagi_full',
    srtPath: path.join(ROOT, '07_subtitles', 'subtitles_sonagi_pilot.srt'),
    outPath: path.join(ROOT, '08_final_video', 'sonagi_pilot.mp4'),
  },
  heungbu: {
    id: 'heungbu',
    title: '작가 미상 「흥부전」 3분 코믹 요약 | 한국 전래동화 만화풍',
    description:
      '원전: 작가 미상 「흥부전」\n유쾌하고 찰진 스토리텔링으로 다시 만나는 우리 고전!\n\n#흥부전 #전래동화 #한국고전 #스토리텔링 #만화',
    tags: '흥부전,놀부,전래동화,한국고전,스토리텔링,만화',
    ocrFile: path.join(ROOT, '02_ocr_text', '02_흥부전', 'full_book.txt'),
    scriptFile: path.join(ROOT, '03_scripts', 'heungbu_full_script.md'),
    imagesDir: path.join(ROOT, '05_export_for_edit', 'heungbu_pilot'),
    audioPath: path.join(ROOT, '06_voice_and_bgm', 'heungbu_gemini_tts.wav'),
    ttsTarget: 'heungbu',
    srtPath: path.join(ROOT, '07_subtitles', 'subtitles_heungbu_pilot.srt'),
    outPath: path.join(ROOT, '08_final_video', 'heungbu_pilot.mp4'),
  },
};

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function runPipeline(bookKey, opts = {}) {
  const cfg = PRESETS[bookKey];
  if (!cfg) throw new Error(`알 수 없는 작품: ${bookKey} (sonagi 또는 heungbu 사용)`);

  const report = {
    book: cfg.id,
    startedAt: new Date().toISOString(),
    stages: {},
  };

  console.log(`\n========== [BookToVideo 통합 파이프라인 시작: ${cfg.id}] ==========`);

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
  console.log(`[2/5 대본/자막 확인] 대본=OK, SRT=${srtOk ? 'OK' : '없음(생략)'}`);

  // Stage 4: Voiceover (reuse if exists unless --regen-audio)
  if (opts.regenAudio || !(await exists(cfg.audioPath))) {
    console.log(`[3/5 음성 생성] Gemini AI TTS 실행 (${cfg.ttsTarget})...`);
    await execFileAsync('node', [path.join(ROOT, 'scripts', 'generate_tts_gemini.mjs'), cfg.ttsTarget], {
      maxBuffer: 10 * 1024 * 1024,
    });
  } else {
    console.log(`[3/5 음성 확인] 기존 Gemini AI 음성 재사용: ${cfg.audioPath}`);
  }
  const audioStat = await fs.stat(cfg.audioPath);
  report.stages.audio = { ok: audioStat.size > 0, file: cfg.audioPath, sizeBytes: audioStat.size };

  // Stage 5: Automated MP4 Render (FFmpeg + Ken Burns + Korean subtitles)
  console.log(`[4/5 영상 자동 렌더링] FFmpeg 시작...`);
  const renderInfo = await renderBookVideo({
    book: cfg.id,
    imagesDir: cfg.imagesDir,
    audioPath: cfg.audioPath,
    srtPath: srtOk ? cfg.srtPath : null,
    outPath: cfg.outPath,
  });

  // Stage 6: QA Gate
  const qaPass = renderInfo.sizeBytes > 100_000 && renderInfo.durationSec > 5;
  report.stages.render = { ok: qaPass, ...renderInfo };
  if (!qaPass) throw new Error(`QA 실패: 출력 MP4가 너무 작거나 짧습니다.`);
  console.log(`[4/5 QA 검증] PASS (${(renderInfo.sizeBytes / 1024 / 1024).toFixed(2)} MB, ${renderInfo.durationSec.toFixed(1)}초, ${renderInfo.width}x${renderInfo.height})`);

  // Stage 7: YouTube Upload (always safe private default; dry-run if no OAuth credentials)
  const credPath = path.join(process.env.USERPROFILE || 'C:\\Users\\minji', '.booktovideo', 'youtube_client_secret.json');
  const hasCred = await exists(credPath);
  const dryRun = opts.forceDryRun || !hasCred;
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

  console.log(`[5/5 유튜브 업로드] 모드: ${dryRun ? 'DRY-RUN (OAuth 설정 전 안전 검증)' : 'PRIVATE 업로드'}`);
  const { stdout: upOut } = await execFileAsync('node', uploadArgs, { maxBuffer: 10 * 1024 * 1024 });
  console.log(upOut.trim());
  report.stages.upload = { ok: true, dryRun, mode: hasCred && !opts.forceDryRun ? 'private' : 'dry-run', stdout: upOut.trim() };

  report.finishedAt = new Date().toISOString();
  const reportPath = path.join(ROOT, '08_final_video', `${cfg.id}_pipeline_report.json`);
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`========== [완료! 리포트 저장: ${reportPath}] ==========\n`);
  return report;
}

async function main() {
  const args = process.argv.slice(2);
  const target = args.find((a) => !a.startsWith('--')) || 'sonagi';
  const regenAudio = args.includes('--regen-audio');
  const forceDryRun = args.includes('--dry-run');

  if (target === 'all') {
    await runPipeline('sonagi', { regenAudio, forceDryRun });
    await runPipeline('heungbu', { regenAudio, forceDryRun });
  } else {
    await runPipeline(target, { regenAudio, forceDryRun });
  }
}

main().catch((err) => {
  console.error('[Pipeline] 오류:', err.message);
  process.exit(1);
});
