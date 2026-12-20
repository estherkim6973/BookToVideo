import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import * as syncModule from '../scripts/sync_subtitles.mjs';
import { probeAudioDuration, validateSrt, syncSrtToAudio } from '../scripts/sync_subtitles.mjs';
import {
  renderBookVideo,
  resolveBinary,
  computeSceneDurations,
  parseSceneWeights,
  escapeFilterPath,
} from '../scripts/render_video.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

/**
 * Create a valid PCM RIFF/WAVE file of exact duration (default: 24kHz, 16-bit, mono).
 */
async function createWavFile(filePath, durationSec, { sampleRate = 24000, channels = 1, bitDepth = 16, extraJunk = false } = {}) {
  const bytesPerSample = (channels * bitDepth) / 8;
  const numSamples = Math.round(durationSec * sampleRate);
  const dataSize = numSamples * bytesPerSample;
  const byteRate = sampleRate * bytesPerSample;

  const fmtChunk = Buffer.alloc(24);
  fmtChunk.write('fmt ', 0);
  fmtChunk.writeUInt32LE(16, 4);
  fmtChunk.writeUInt16LE(1, 8); // PCM
  fmtChunk.writeUInt16LE(channels, 10);
  fmtChunk.writeUInt32LE(sampleRate, 12);
  fmtChunk.writeUInt32LE(byteRate, 16);
  fmtChunk.writeUInt16LE(bytesPerSample, 20);
  fmtChunk.writeUInt16LE(bitDepth, 22);

  const chunks = [fmtChunk];
  if (extraJunk) {
    // Odd-sized JUNK chunk payload (5 bytes -> 1 pad byte) to test RIFF word alignment
    const junk = Buffer.alloc(8 + 6);
    junk.write('JUNK', 0);
    junk.writeUInt32LE(5, 4);
    junk.write('HELLO', 8);
    chunks.push(junk);
  }

  const dataHeader = Buffer.alloc(8);
  dataHeader.write('data', 0);
  dataHeader.writeUInt32LE(dataSize, 4);
  const pcmData = Buffer.alloc(dataSize); // silent PCM samples
  chunks.push(dataHeader, pcmData);

  const bodyLen = chunks.reduce((sum, b) => sum + b.length, 0);
  const riffHead = Buffer.alloc(12);
  riffHead.write('RIFF', 0);
  riffHead.writeUInt32LE(4 + bodyLen, 4);
  riffHead.write('WAVE', 8);

  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, Buffer.concat([riffHead, ...chunks]));
}

function formatTime(sec) {
  const msTotal = Math.round(sec * 1000);
  const h = Math.floor(msTotal / 3_600_000);
  const m = Math.floor((msTotal % 3_600_000) / 60_000);
  const s = Math.floor((msTotal % 60_000) / 1000);
  const ms = msTotal % 1000;
  return (
    String(h).padStart(2, '0') +
    ':' +
    String(m).padStart(2, '0') +
    ':' +
    String(s).padStart(2, '0') +
    ',' +
    String(ms).padStart(3, '0')
  );
}

function buildSrtFromLines(lines, totalEndSec) {
  const step = totalEndSec / lines.length;
  return (
    lines
      .map((text, i) => {
        const start = i * step;
        const end = i === lines.length - 1 ? totalEndSec : (i + 1) * step - 0.1;
        return `${i + 1}\n${formatTime(start)} --> ${formatTime(end)}\n${text}`;
      })
      .join('\n\n') + '\n'
  );
}

function extractCueTimestampsMs(srtText) {
  const blocks = srtText.trim().split(/\n\s*\n+/);
  return blocks.map((block) => {
    const lines = block.split('\n');
    const m = lines[1].match(/^(\d{2}):(\d{2}):(\d{2}),(\d{3}) --> (\d{2}):(\d{2}):(\d{2}),(\d{3})$/);
    assert.ok(m, `Expected strict timestamp line, got: ${lines[1]}`);
    const toMs = (h, min, s, ms) => ((Number(h) * 60 + Number(min)) * 60 + Number(s)) * 1000 + Number(ms);
    return {
      index: Number(lines[0]),
      startMs: toMs(m[1], m[2], m[3], m[4]),
      endMs: toMs(m[5], m[6], m[7], m[8]),
      text: lines.slice(2).join('\n'),
    };
  });
}

describe('BookToVideo SRT sync, WAV probing, validation & scene weights', () => {
  let tmpDir;
  let heungbuWav;
  let sonagiWav;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'booktovideo-srt-test-'));
    heungbuWav = path.join(tmpDir, 'heungbu_52_8s.wav');
    sonagiWav = path.join(tmpDir, 'sonagi_152_2s.wav');
    await createWavFile(heungbuWav, 52.8);
    await createWavFile(sonagiWav, 152.2);
  });

  after(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('exports exact required named functions from scripts/sync_subtitles.mjs', () => {
    const exportedKeys = Object.keys(syncModule).sort();
    assert.deepEqual(exportedKeys, ['probeAudioDuration', 'syncSrtToAudio', 'validateSrt']);
  });

  it('probeAudioDuration accurately reads 52.8s and 152.2s 24kHz 16-bit mono WAV files (with pure-JS fallback)', async () => {
    const d1 = await probeAudioDuration(heungbuWav);
    const d2 = await probeAudioDuration(sonagiWav);
    assert.ok(Math.abs(d1 - 52.8) < 0.001, `Expected 52.8s, got ${d1}`);
    assert.ok(Math.abs(d2 - 152.2) < 0.001, `Expected 152.2s, got ${d2}`);

    // Explicitly force pure-JS RIFF parser fallback by passing a missing ffprobe path
    const d1Fallback = await probeAudioDuration(heungbuWav, '/nonexistent/ffprobe-bin');
    assert.ok(Math.abs(d1Fallback - 52.8) < 0.001, `Fallback expected 52.8s, got ${d1Fallback}`);

    // Verify RIFF chunk walker handles extra odd-sized chunks before 'data'
    const junkWav = path.join(tmpDir, 'with_junk_12_5s.wav');
    await createWavFile(junkWav, 12.5, { extraJunk: true });
    const dJunk = await probeAudioDuration(junkWav, '/nonexistent/ffprobe-bin');
    assert.ok(Math.abs(dJunk - 12.5) < 0.001, `Expected 12.5s with JUNK chunk, got ${dJunk}`);
  });

  it('Mode B: rescales 184.5s Heungbu SRT to fit 52.8s WAV cleanly without overlap or overflow', async () => {
    const sampleLines = [
      '굶어 죽기 직전, 형님 댁 부엌에 숨어든 동생 흥부.',
      '밥을 푸던 형수가 냅다 밥주걱으로 뺨을 갈깁니다!',
      '형수님! 먹여 주시면서 치니 고맙습니다. 이쪽도 마저 쳐 주십시오!',
      '돌아온 건 시커먼 부지깽이! 원전은 훨씬 맵고 웃깁니다.',
      '형 놀부는 호박에 말뚝 박기까지 일삼는 조선 1티어 트롤이었습니다.',
      '반대로 흥부는 굶는 이에겐 밥을 덜어 주는 착한 아우였죠.',
      '이른 봄, 처마 밑 제비 둥지를 구렁이가 덮쳤습니다.',
      '흥부는 대나무 껍질과 오색 당사로 제비 다리를 정성껏 동여매 줬습니다.',
      '짹! 은혜 꼭 갚겠습니다!',
      '다음 해 삼짇날, 돌아온 제비가 보은표 박씨를 떨어뜨렸습니다.',
      '큰북만 한 박이 갈라지자 쌀밥과 엽전과 비단이 쏟아져 나왔습니다!',
      '배가 아픈 놀부는 멀쩡한 제비 다리를 직접 꺾어 묶어 줬습니다.',
      '보구풍 박을 열자 방망이 든 도깨비 떼가 우르르 쏟아져 나왔습니다!',
      '하루아침에 알거지가 된 놀부가 흥부네 대문 앞에서 눈물로 빌었습니다.',
      '형님, 형제는 한 몸입니다. 어서 따뜻한 진지부터 드시지요.',
      '오늘의 한 줄 교훈! 제비 다리는 고쳐 주는 것이지, 꺾는 게 아닙니다.',
    ];
    const brokenSrt = buildSrtFromLines(sampleLines, 184.5);
    const inSrt = path.join(tmpDir, 'heungbu_184_5s.srt');
    const outSrt = path.join(tmpDir, 'heungbu_synced.srt');
    await fs.writeFile(inSrt, brokenSrt, 'utf8');

    const preCheck = validateSrt(brokenSrt, 52.8);
    assert.equal(preCheck.valid, false);
    assert.ok(preCheck.errors.some((e) => /overflow/i.test(e)));

    const res = await syncSrtToAudio({
      srtPath: inSrt,
      audioPath: heungbuWav,
      outPath: outSrt,
    });

    assert.equal(res.mode, 'srt');
    assert.equal(res.adjusted, true);
    assert.equal(res.cueCount, sampleLines.length);
    assert.ok(Math.abs(res.originalEndSec - 184.5) < 0.01);
    assert.ok(Math.abs(res.audioDurationSec - 52.8) < 0.001);
    assert.ok(res.syncedEndSec <= 52.8 - 0.15 + 0.001, `syncedEndSec=${res.syncedEndSec}`);
    assert.ok(res.syncedEndSec >= 52.0, `syncedEndSec=${res.syncedEndSec} too early`);

    const syncedText = await fs.readFile(outSrt, 'utf8');
    const postCheck = validateSrt(syncedText, 52.8);
    assert.equal(postCheck.valid, true, `Unexpected errors: ${postCheck.errors.join('; ')}`);
    assert.equal(postCheck.warnings.length, 0);

    const cues = extractCueTimestampsMs(syncedText);
    assert.equal(cues.length, sampleLines.length);
    for (let i = 0; i < cues.length; i++) {
      assert.equal(cues[i].index, i + 1);
      assert.ok(cues[i].endMs - cues[i].startMs >= 800, `Cue ${i + 1} duration too short`);
      if (i > 0) {
        const gap = cues[i].startMs - cues[i - 1].endMs;
        assert.ok(gap >= 80, `Cue ${i + 1} gap ${gap}ms < 80ms`);
      }
    }
  });

  it('Mode B: rescales 178s Sonagi SRT to fit 152.2s WAV cleanly and preserves already-synced SRT', async () => {
    const lines = [
      '누군가를 떠올릴 때, 얼굴보다 먼저 그날의 날씨나 옷 색깔이 기억나는 분 계신가요.',
      '황순원의 소나기는 맑은 날 갑자기 쏟아진 비와 분홍빛 스웨터에 대한 조용한 기억이죠.',
      '이야기는 시골 개울가 징검다리에서 시작됩니다.',
      '서울에서 내려온 소녀는 며칠째 징검다리에 앉아 물장난을 합니다.',
      '그 어색한 침묵을 먼저 깬 건 소녀였습니다.',
      '조약돌 하나를 집어 던지며 장난스레 타박하자 소년은 주머니에 돌을 챙겨 넣습니다.',
      '어느 맑은 오후, 두 아이는 함께 산길을 걸었습니다.',
      '소년은 도라지꽃과 마타리꽃을 꺾어 소녀에게 건넵니다.',
      '하지만 맑던 하늘이 갑자기 어두워지며 굵은 소나기가 쏟아집니다.',
      '소년은 들판의 수숫단을 덧세워 소녀를 들여보내고 입구를 막아 섭니다.',
      '비가 그친 뒤 도랑물을 업혀 건너며 분홍 스웨터에 진흙물 자국이 남습니다.',
      '소나기는 금방 그치지만 우리 마음속에는 짧았지만 헛되지 않았던 계절이 남습니다.',
    ];
    const driftedSrt = buildSrtFromLines(lines, 178.0);
    const inSrt = path.join(tmpDir, 'sonagi_178s.srt');
    const outSrt = path.join(tmpDir, 'sonagi_synced.srt');
    await fs.writeFile(inSrt, driftedSrt, 'utf8');

    const res = await syncSrtToAudio({
      srtPath: inSrt,
      audioPath: sonagiWav,
      outPath: outSrt,
    });

    assert.equal(res.mode, 'srt');
    assert.equal(res.adjusted, true);
    assert.ok(Math.abs(res.originalEndSec - 178.0) < 0.01);
    assert.ok(res.syncedEndSec <= 152.2 - 0.15 + 0.001);
    assert.ok(res.syncedEndSec >= 151.0);

    const syncedText = await fs.readFile(outSrt, 'utf8');
    const qa = validateSrt(syncedText, 152.2);
    assert.equal(qa.valid, true, `Unexpected errors: ${qa.errors.join('; ')}`);
    assert.equal(qa.warnings.length, 0);

    // Re-running sync on the already-synced SRT should report adjusted=false
    const rerunOut = path.join(tmpDir, 'sonagi_rerun.srt');
    const res2 = await syncSrtToAudio({
      srtPath: outSrt,
      audioPath: sonagiWav,
      outPath: rerunOut,
    });
    assert.equal(res2.mode, 'srt');
    assert.equal(res2.adjusted, false);
    assert.equal(res2.syncedEndSec, res.syncedEndSec);
  });

  it('Mode A: generates frame-accurate SRT from tracksDir numbered WAV files + TRACK_LIST.csv', async () => {
    const tracksDir = path.join(tmpDir, 'drama_tracks');
    const trackSpecs = [
      { fname: '001_내레이션.wav', dur: 3.2, speaker: '내레이션', text: '맑은 가을날 오후, 시골 개울가 징검다리였습니다.' },
      { fname: '002_소녀.wav', dur: 2.4, speaker: '소녀', text: '거기 너, 며칠째 거기 앉아서 나만 쳐다보지?' },
      { fname: '003_소년.wav', dur: 4.1, speaker: '소년', text: '아… 아니야. 그냥 물 구경한 거야.' },
      { fname: '004_소녀.wav', dur: 2.8, speaker: '소녀', text: '거짓말. 비켜 봐, 나 먼저 건너갈래.' },
    ];

    for (const spec of trackSpecs) {
      await createWavFile(path.join(tracksDir, spec.fname), spec.dur);
    }
    const csvRows = [
      '\uFEFFclip,speaker,voiceName,filename,text',
      ...trackSpecs.map((s, idx) => `${String(idx + 1).padStart(3, '0')},${s.speaker},Aoede,${s.fname},"${s.text}"`),
    ];
    await fs.writeFile(path.join(tracksDir, 'TRACK_LIST.csv'), csvRows.join('\n'), 'utf8');

    // Merged audio matches generate_sonagi_drama_audio.mjs: sum(tracks) + N * 0.45s pause
    const mergedDur = trackSpecs.reduce((sum, s) => sum + s.dur, 0) + trackSpecs.length * 0.45;
    const mergedWav = path.join(tmpDir, 'drama_merged.wav');
    await createWavFile(mergedWav, mergedDur);

    const outSrt = path.join(tmpDir, 'drama_synced.srt');
    const res = await syncSrtToAudio({
      audioPath: mergedWav,
      tracksDir,
      outPath: outSrt,
    });

    assert.equal(res.mode, 'tracks');
    assert.equal(res.adjusted, true);
    assert.equal(res.cueCount, 4);

    const raw = await fs.readFile(outSrt, 'utf8');
    const qa = validateSrt(raw, mergedDur);
    assert.equal(qa.valid, true, `Track mode QA failed: ${qa.errors.join('; ')}`);

    const cues = extractCueTimestampsMs(raw);
    assert.deepEqual(
      cues.map((c) => [c.startMs, c.endMs]),
      [
        [0, 3200],
        [3650, 6050],
        [6500, 10600],
        [11050, 13850],
      ]
    );
    assert.equal(cues[0].text, trackSpecs[0].text);
    assert.equal(cues[3].text, trackSpecs[3].text);
  });

  it('Mode C: generates text-length-proportional SRT directly from markdown script when srtPath is missing', async () => {
    const sonagiScript = path.join(ROOT, '03_scripts', 'sonagi_full_script.md');
    const outSonagi = path.join(tmpDir, 'sonagi_from_script.srt');
    const resSonagi = await syncSrtToAudio({
      audioPath: sonagiWav,
      scriptPath: sonagiScript,
      outPath: outSonagi,
    });

    assert.equal(resSonagi.mode, 'script');
    assert.equal(resSonagi.adjusted, true);
    assert.ok(resSonagi.cueCount >= 10, `Expected >= 10 cues, got ${resSonagi.cueCount}`);
    assert.ok(resSonagi.syncedEndSec <= 152.2 - 0.15 + 0.001);

    const rawSonagi = await fs.readFile(outSonagi, 'utf8');
    const qaSonagi = validateSrt(rawSonagi, 152.2);
    assert.equal(qaSonagi.valid, true, `Sonagi script SRT invalid: ${qaSonagi.errors.join('; ')}`);
    assert.equal(qaSonagi.warnings.length, 0);
    // Ensure mid-sentence quotation marks are preserved and metadata excluded
    assert.ok(rawSonagi.includes('"좋아한다"는'), 'Mid-sentence quotes must be preserved');
    assert.ok(!rawSonagi.includes('QA 메모'));
    assert.ok(!rawSonagi.includes('04_assets/images'));

    const heungbuScript = path.join(ROOT, '03_scripts', 'heungbu_full_script.md');
    const outHeungbu = path.join(tmpDir, 'heungbu_from_script.srt');
    const resHeungbu = await syncSrtToAudio({
      audioPath: heungbuWav,
      scriptPath: heungbuScript,
      outPath: outHeungbu,
    });

    assert.equal(resHeungbu.mode, 'script');
    assert.equal(resHeungbu.adjusted, true);
    assert.ok(resHeungbu.cueCount >= 15);
    const rawHeungbu = await fs.readFile(outHeungbu, 'utf8');
    const qaHeungbu = validateSrt(rawHeungbu, 52.8);
    assert.equal(qaHeungbu.valid, true, `Heungbu script SRT invalid: ${qaHeungbu.errors.join('; ')}`);
    assert.ok(!rawHeungbu.includes('등장인물 보이스 태그'));
    assert.ok(!rawHeungbu.includes('컷 마커'));
    assert.ok(!rawHeungbu.includes('BGM'));
  });

  it('validateSrt catches overlaps, audio overflow, drift/underflow, bad indices, bad format, and empty cues', () => {
    const overlapping = [
      '1',
      '00:00:00,000 --> 00:00:05,000',
      '첫 번째 자막',
      '',
      '2',
      '00:00:04,200 --> 00:00:08,000',
      '겹치는 두 번째 자막',
    ].join('\n');
    const resOverlap = validateSrt(overlapping, 10.0);
    assert.equal(resOverlap.valid, false);
    assert.ok(resOverlap.errors.some((e) => /overlap/i.test(e)));

    const overflowing = [
      '1',
      '00:00:00,000 --> 00:01:00,000',
      '너무 긴 자막',
    ].join('\n');
    const resOverflow = validateSrt(overflowing, 52.8);
    assert.equal(resOverflow.valid, false);
    assert.equal(resOverflow.maxEndSec, 60);
    assert.ok(resOverflow.errors.some((e) => /overflow/i.test(e)));

    const underflow = [
      '1',
      '00:00:00,000 --> 00:00:15,000',
      '너무 일찍 끝나는 자막',
    ].join('\n');
    const resUnderflow = validateSrt(underflow, 52.8);
    assert.equal(resUnderflow.valid, true);
    assert.ok(resUnderflow.warnings.some((w) => /drift|underflow/i.test(w)));

    const badStructure = [
      '1',
      '00:00:00.000 --> 00:00:02.000',
      '',
      '',
      '3',
      '00:00:05,000 --> 00:00:04,000',
      '역전된 타임스탬프',
    ].join('\n');
    const resBad = validateSrt(badStructure);
    assert.equal(resBad.valid, false);
    assert.ok(resBad.errors.length >= 4);
  });

  it('calculates proportional scene-weight durations for sonagi_full_script.md and heungbu_full_script.md', async () => {
    const sonagiScript = path.join(ROOT, '03_scripts', 'sonagi_full_script.md');
    const sonagiWeights = await parseSceneWeights(sonagiScript);
    assert.equal(sonagiWeights.length, 5, 'Sonagi full script should have 5 scenes');
    assert.ok(sonagiWeights.every((s) => s.charCount > 50));

    const sonagiTotal = 153.7;
    const sonagiDurs = await computeSceneDurations({
      imageCount: 5,
      totalDur: sonagiTotal,
      scriptPath: sonagiScript,
    });
    assert.equal(sonagiDurs.length, 5);
    const sonagiSum = sonagiDurs.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sonagiSum - sonagiTotal) < 0.01, `Sum ${sonagiSum} != ${sonagiTotal}`);
    // Verify NOT blind equal split and ordering matches spoken character counts
    assert.ok(new Set(sonagiDurs).size > 1, 'Durations should vary proportionally to scene text');
    const maxWeightIdx = sonagiWeights.reduce((best, s, idx, arr) => (s.charCount > arr[best].charCount ? idx : best), 0);
    const minWeightIdx = sonagiWeights.reduce((best, s, idx, arr) => (s.charCount < arr[best].charCount ? idx : best), 0);
    assert.ok(sonagiDurs[maxWeightIdx] > sonagiDurs[minWeightIdx]);

    const heungbuScript = path.join(ROOT, '03_scripts', 'heungbu_full_script.md');
    const heungbuWeights = await parseSceneWeights(heungbuScript);
    assert.equal(heungbuWeights.length, 6, 'Heungbu full script should have 6 sections (Prologue + 4 Scenes + Ending)');
    assert.ok(heungbuWeights[0].heading.startsWith('Prologue'));
    assert.ok(heungbuWeights[5].heading.startsWith('Ending'));
    assert.ok(heungbuWeights.every((s) => s.charCount > 50));

    const heungbuTotal = 54.3;
    const heungbuDurs = await computeSceneDurations({
      imageCount: 6,
      totalDur: heungbuTotal,
      scriptPath: heungbuScript,
    });
    assert.equal(heungbuDurs.length, 6);
    const heungbuSum = heungbuDurs.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(heungbuSum - heungbuTotal) < 0.01, `Sum ${heungbuSum} != ${heungbuTotal}`);
    assert.ok(new Set(heungbuDurs).size > 1);

    // Mismatched image count falls back to equal split
    const fallbackDurs = await computeSceneDurations({
      imageCount: 4,
      totalDur: 40,
      scriptPath: heungbuScript,
    });
    assert.deepEqual(fallbackDurs, [10, 10, 10, 10]);

    // Explicit sceneDurations takes precedence when matching imageCount
    const explicit = await computeSceneDurations({
      imageCount: 3,
      totalDur: 30,
      sceneDurations: [8.5, 11.5, 10],
      scriptPath: heungbuScript,
    });
    assert.deepEqual(explicit, [8.5, 11.5, 10]);
  });

  it('escapeFilterPath handles both Windows and POSIX paths cleanly', () => {
    assert.equal(
      escapeFilterPath('C:\\Users\\minji\\BookToVideo\\07_subtitles\\sub.srt', 'win32'),
      'C\\:/Users/minji/BookToVideo/07_subtitles/sub.srt'
    );
    assert.equal(
      escapeFilterPath('/home/antigravity/BookToVideo/07_subtitles/sub.srt', 'linux'),
      '/home/antigravity/BookToVideo/07_subtitles/sub.srt'
    );
    assert.equal(
      escapeFilterPath('/tmp/test:1/sub.srt', 'linux'),
      '/tmp/test\\:1/sub.srt'
    );
  });

  it('supports CLI execution of scripts/sync_subtitles.mjs', async () => {
    const cliIn = path.join(tmpDir, 'cli_in.srt');
    const cliOut = path.join(tmpDir, 'cli_out.srt');
    await fs.writeFile(
      cliIn,
      buildSrtFromLines(['첫 번째 CLI 테스트 문장입니다.', '두 번째 CLI 테스트 문장입니다.', '세 번째 마무리 문장입니다.'], 184.5),
      'utf8'
    );

    const { stdout } = await execFileAsync('node', [
      path.join(ROOT, 'scripts', 'sync_subtitles.mjs'),
      '--audio', heungbuWav,
      '--srt', cliIn,
      '--out', cliOut,
    ]);

    const parsed = JSON.parse(stdout);
    assert.equal(parsed.mode, 'srt');
    assert.equal(parsed.adjusted, true);
    assert.equal(parsed.validation.valid, true);
    assert.ok(parsed.syncedEndSec <= 52.8 - 0.15 + 0.001);
  });

  it('Mode A without CSV (scriptPath matching) and Mode B overlap repair, under-drift & in-place write', async () => {
    // 1. Mode A matched against scriptPath without TRACK_LIST.csv
    const scriptTracksDir = path.join(tmpDir, 'tracks_no_csv');
    const miniScript = path.join(tmpDir, 'mini_script.md');
    await fs.writeFile(
      miniScript,
      [
        '## Scene 1. 시작',
        '- **[내레이션]** 첫 번째 대사입니다.',
        '- **[소녀]** 두 번째 대사입니다.',
        '- **[소년]** 세 번째 대사입니다.',
      ].join('\n'),
      'utf8'
    );
    await createWavFile(path.join(scriptTracksDir, '001_narr.wav'), 2.0);
    await createWavFile(path.join(scriptTracksDir, '002_girl.wav'), 3.0);
    await createWavFile(path.join(scriptTracksDir, '003_boy.wav'), 2.5);
    const mergedMini = path.join(tmpDir, 'mini_merged.wav');
    await createWavFile(mergedMini, 2.0 + 3.0 + 2.5 + 2 * 0.45); // N-1 pauses (8.4s)

    const outTrackNoCsv = path.join(tmpDir, 'mini_tracks.srt');
    const resTracks = await syncSrtToAudio({
      audioPath: mergedMini,
      tracksDir: scriptTracksDir,
      scriptPath: miniScript,
      outPath: outTrackNoCsv,
    });
    assert.equal(resTracks.mode, 'tracks');
    assert.equal(resTracks.cueCount, 3);
    const cuesNoCsv = extractCueTimestampsMs(await fs.readFile(outTrackNoCsv, 'utf8'));
    assert.deepEqual(
      cuesNoCsv.map((c) => [c.startMs, c.endMs]),
      [
        [0, 2000],
        [2450, 5450],
        [5900, 8400],
      ]
    );

    // 2. Mode B repairs overlapping cues in-place (outPath omitted) even when end is near audioDurationSec
    const overlapPath = path.join(tmpDir, 'overlap_inplace.srt');
    await fs.writeFile(
      overlapPath,
      [
        '1',
        '00:00:00,000 --> 00:00:30,000',
        '겹치는 첫 번째 대사입니다.',
        '',
        '2',
        '00:00:25,000 --> 00:00:52,500',
        '겹치는 두 번째 대사입니다.',
      ].join('\n') + '\n',
      'utf8'
    );
    const resRepair = await syncSrtToAudio({
      srtPath: overlapPath,
      audioPath: heungbuWav,
    });
    assert.equal(resRepair.outPath, overlapPath);
    assert.equal(resRepair.adjusted, true);
    const repairedQa = validateSrt(await fs.readFile(overlapPath, 'utf8'), 52.8);
    assert.equal(repairedQa.valid, true);

    // 3. Mode B rescales under-timed SRT (> 4% shorter than audio)
    const shortSrt = path.join(tmpDir, 'short_90s.srt');
    await fs.writeFile(
      shortSrt,
      buildSrtFromLines(['첫 문장입니다.', '둘째 문장입니다.', '셋째 문장입니다.'], 90.0),
      'utf8'
    );
    const shortOut = path.join(tmpDir, 'short_synced.srt');
    const resShort = await syncSrtToAudio({
      srtPath: shortSrt,
      audioPath: sonagiWav,
      outPath: shortOut,
    });
    assert.equal(resShort.adjusted, true);
    assert.ok(resShort.syncedEndSec >= 151.0 && resShort.syncedEndSec <= 152.05);
  });

  it('renderBookVideo resolves PATH binaries, syncs & QA-gates SRT, and passes variable scene durations to FFmpeg', async () => {
    const fakeBinDir = path.join(tmpDir, 'fake_bin');
    const argsLog = path.join(tmpDir, 'ffmpeg_args.json');
    const imgDir = path.join(tmpDir, 'sonagi_imgs');
    await fs.mkdir(fakeBinDir, { recursive: true });
    await fs.mkdir(imgDir, { recursive: true });

    for (let i = 1; i <= 5; i++) {
      await fs.writeFile(path.join(imgDir, `scene_0${i}.jpg`), Buffer.from('fakejpg'));
    }

    const fakeFfmpeg = path.join(fakeBinDir, 'ffmpeg');
    const fakeFfprobe = path.join(fakeBinDir, 'ffprobe');

    await fs.writeFile(
      fakeFfmpeg,
      `#!/usr/bin/env node
import fs from 'node:fs';
const args = process.argv.slice(2);
if (args.includes('-version')) {
  console.log('ffmpeg version stub-7.0');
  process.exit(0);
}
fs.writeFileSync(${JSON.stringify(argsLog)}, JSON.stringify(args, null, 2));
const outFile = args[args.length - 1];
fs.writeFileSync(outFile, Buffer.alloc(150000, 1));
`,
      { mode: 0o755 }
    );

    await fs.writeFile(
      fakeFfprobe,
      `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes('-version')) {
  console.log('ffprobe version stub-7.0');
  process.exit(0);
}
const target = args[args.length - 1];
if (target.endsWith('.mp4')) {
  console.log('152.200');
  process.exit(0);
}
// Let WAV files also probe cleanly via stub or return 152.200
console.log('152.200');
`,
      { mode: 0o755 }
    );

    const brokenSrtPath = path.join(tmpDir, 'subtitles_sonagi_pilot.srt');
    await fs.writeFile(
      brokenSrtPath,
      buildSrtFromLines(
        ['첫 번째 소나기 자막입니다.', '두 번째 소나기 자막입니다.', '세 번째 소나기 자막입니다.', '네 번째 마무리 자막입니다.'],
        178.0
      ),
      'utf8'
    );
    const outMp4 = path.join(tmpDir, 'out', 'sonagi_pilot.mp4');
    const origPathEnv = process.env.PATH;

    try {
      process.env.PATH = `${fakeBinDir}${path.delimiter}${origPathEnv}`;
      const resolvedFfmpeg = await resolveBinary('ffmpeg');
      assert.ok(resolvedFfmpeg === 'ffmpeg' || resolvedFfmpeg.endsWith('ffmpeg'));

      const renderInfo = await renderBookVideo({
        book: 'sonagi',
        imagesDir: imgDir,
        audioPath: sonagiWav,
        srtPath: brokenSrtPath,
        scriptPath: path.join(ROOT, '03_scripts', 'sonagi_full_script.md'),
        outPath: outMp4,
      });

      assert.equal(renderInfo.outPath, outMp4);
      assert.equal(renderInfo.sizeBytes, 150000);
      assert.equal(renderInfo.imagesUsed, 5);
      assert.equal(renderInfo.sceneDurations.length, 5);
      assert.ok(new Set(renderInfo.sceneDurations).size > 1, 'Expected scene-weighted durations, not equal split');
      assert.ok(renderInfo.srtSync, 'Expected srtSync metrics in renderBookVideo return object');
      assert.equal(renderInfo.srtSync.adjusted, true);
      assert.equal(renderInfo.srtSync.validation.valid, true);
      assert.ok(renderInfo.srtSync.outPath.endsWith('.synced.srt'));

      // Inspect exact FFmpeg CLI args
      const recordedArgs = JSON.parse(await fs.readFile(argsLog, 'utf8'));
      const tValues = [];
      for (let i = 0; i < recordedArgs.length; i++) {
        if (recordedArgs[i] === '-t') tValues.push(Number(recordedArgs[i + 1]));
      }
      assert.equal(tValues.length, 5);
      assert.deepEqual(tValues, renderInfo.sceneDurations);

      const fcIdx = recordedArgs.indexOf('-filter_complex');
      assert.ok(fcIdx !== -1);
      const filterComplex = recordedArgs[fcIdx + 1];
      assert.ok(filterComplex.includes('.synced.srt'), 'FFmpeg filter_complex must burn the synced SRT');
    } finally {
      process.env.PATH = origPathEnv;
    }
  });
});

