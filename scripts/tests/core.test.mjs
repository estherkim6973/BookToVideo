import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeFilterPath, pcmToWav, sha256String } from '../lib/media.mjs';
import {
  formatSrtTime,
  parseSrtTimestamp,
  validateSrt,
  buildProportionalSrt,
  buildClipSyncedSrt,
} from '../lib/srt.mjs';

test('pcmToWav creates a valid RIFF/WAVE PCM header and payload size', () => {
  const pcm = Buffer.alloc(4800, 0x11);
  const wav = pcmToWav(pcm, 24000, 1, 16);
  assert.equal(wav.length, 44 + pcm.length);
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wav.readUInt32LE(4), 36 + pcm.length);
  assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(40), pcm.length);
});

test('escapeFilterPath normalizes Windows paths for FFmpeg filters', () => {
  const out = escapeFilterPath("C:\\Users\\minji\\Book's\\test.srt");
  assert.equal(out, "C\\:/Users/minji/Book\\'s/test.srt");
});

test('sha256String returns deterministic 64-char hex digest', () => {
  const a = sha256String('sonagi');
  const b = sha256String('sonagi');
  assert.equal(a, b);
  assert.equal(a.length, 64);
});

test('formatSrtTime and parseSrtTimestamp round-trip cleanly', () => {
  const ts = formatSrtTime(3661.234);
  assert.equal(ts, '01:01:01,234');
  assert.equal(parseSrtTimestamp(ts), 3661.234);
  assert.equal(parseSrtTimestamp('bad'), null);
});

test('validateSrt passes valid SRT and catches overlap / bad index', () => {
  const valid =
    '1\n00:00:00,400 --> 00:00:02,000\n안녕하세요.\n\n' +
    '2\n00:00:02,100 --> 00:00:04,500\n소나기 이야기입니다.\n';
  const okRes = validateSrt(valid);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.count, 2);

  const overlap =
    '1\n00:00:00,000 --> 00:00:03,000\n첫 줄\n\n' +
    '2\n00:00:02,500 --> 00:00:05,000\n겹치는 줄\n';
  assert.equal(validateSrt(overlap).ok, false);

  const badIdx =
    '1\n00:00:00,000 --> 00:00:01,000\n첫 줄\n\n' +
    '3\n00:00:01,100 --> 00:00:02,000\n번호 오류\n';
  assert.equal(validateSrt(badIdx).ok, false);
});

test('buildProportionalSrt produces valid non-overlapping SRT across duration', () => {
  const srt = buildProportionalSrt(
    ['첫 번째 짧은 문장입니다.', '두 번째는 조금 더 길고 감성적인 문장으로 구성했습니다.', '마지막 문장입니다.'],
    30.0
  );
  const res = validateSrt(srt);
  assert.equal(res.ok, true, res.errors.join('; '));
  assert.equal(res.count, 3);
});

test('buildClipSyncedSrt uses exact measured clip durations and pause gaps', () => {
  const srt = buildClipSyncedSrt([
    { text: '[소녀] 거기 너!', durationSec: 1.5, pauseAfterSec: 0.45 },
    { text: '[소년] 아, 아니야.', durationSec: 2.0, pauseAfterSec: 0.45 },
  ]);
  const res = validateSrt(srt);
  assert.equal(res.ok, true, res.errors.join('; '));
  assert.ok(srt.includes('00:00:00,000 --> 00:00:01,500'));
  assert.ok(srt.includes('00:00:01,950 --> 00:00:03,950'));
});
