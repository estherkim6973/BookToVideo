import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { GEMINI_VOICE_PRESETS, pcmToWav } from '../scripts/generate_tts_gemini.mjs';
import { createStudioServer } from '../web/server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

async function startTempServer(opts = {}) {
  const server = createStudioServer(opts);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test('pcmToWav produces valid 24kHz mono 16-bit WAV buffer', () => {
  const pcm = Buffer.alloc(4800, 0); // 0.1s silence at 24kHz 16-bit mono
  const wav = pcmToWav(pcm, 24000, 1, 16);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.length, 44 + pcm.length);
  assert.ok(GEMINI_VOICE_PRESETS.some((v) => v.id === 'Aoede'));
  assert.ok(GEMINI_VOICE_PRESETS.some((v) => v.id === 'Leda'));
});

test('web/app.js uses real HTML5 Audio with zero robotic speechSynthesis and all audioTracks exist', async () => {
  const appJs = await fs.readFile(path.join(ROOT, 'web', 'app.js'), 'utf8');
  assert.equal(/speechSynthesis|SpeechSynthesisUtterance/i.test(appJs), false, 'web/app.js must not use robotic speechSynthesis');

  const dataJs = await fs.readFile(path.join(ROOT, 'web', 'data.js'), 'utf8');
  const mp3Matches = [...dataJs.matchAll(/assets\/audio\/[\w\-]+\.mp3/g)].map((m) => m[0]);
  const uniqueMp3s = [...new Set(mp3Matches)];
  assert.ok(uniqueMp3s.length >= 5, `expected at least 5 AI MP3 tracks, got ${uniqueMp3s.length}`);

  for (const rel of uniqueMp3s) {
    const stat = await fs.stat(path.join(ROOT, 'web', rel));
    assert.ok(stat.size > 100_000, `${rel} should be a non-empty AI audio file`);
  }
});

test('server serves AI MP3 audio with Accept-Ranges and HTTP 206 partial seeking', async () => {
  const { server, baseUrl } = await startTempServer();
  try {
    const resFull = await fetch(`${baseUrl}/assets/audio/sonagi_short_ai.mp3`);
    assert.equal(resFull.status, 200);
    assert.equal(resFull.headers.get('content-type'), 'audio/mpeg');
    assert.equal(resFull.headers.get('accept-ranges'), 'bytes');
    const fullBytes = new Uint8Array(await resFull.arrayBuffer());
    assert.ok(fullBytes.length > 100_000);

    const resRange = await fetch(`${baseUrl}/assets/audio/sonagi_short_ai.mp3`, {
      headers: { Range: 'bytes=0-1023' },
    });
    assert.equal(resRange.status, 206);
    assert.equal(resRange.headers.get('content-range'), `bytes 0-1023/${fullBytes.length}`);
    const chunk = new Uint8Array(await resRange.arrayBuffer());
    assert.equal(chunk.length, 1024);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('GET /api/voices and POST /api/tts-preview validate inputs and synthesize WAV when key is set', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'btv-tts-'));
  const fakeEnv = path.join(tmpDir, '.booktovideo.env');
  await fs.writeFile(fakeEnv, 'GEMINI_API_KEY=test_key_for_unit_test\n', 'utf8');

  let calledWith = null;
  const stubSynthesize = async (opts) => {
    calledWith = opts;
    return pcmToWav(Buffer.alloc(2400, 1), 24000, 1, 16);
  };

  const { server, baseUrl } = await startTempServer({
    rootDir: ROOT,
    envOptions: { envFile: fakeEnv, env: {} },
    synthesizeTts: stubSynthesize,
  });

  try {
    const voicesRes = await fetch(`${baseUrl}/api/voices`);
    assert.equal(voicesRes.status, 200);
    const voicesJson = await voicesRes.json();
    assert.equal(voicesJson.ok, true);
    assert.equal(voicesJson.liveReady, true);
    assert.ok(Array.isArray(voicesJson.voices) && voicesJson.voices.length >= 6);

    const badEmpty = await fetch(`${baseUrl}/api/tts-preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '   ', voiceName: 'Aoede' }),
    });
    assert.equal(badEmpty.status, 400);

    const badVoice = await fetch(`${baseUrl}/api/tts-preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '안녕하세요', voiceName: 'RobotVoice999' }),
    });
    assert.equal(badVoice.status, 400);

    const okRes = await fetch(`${baseUrl}/api/tts-preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '따뜻한 가을날의 소나기입니다.', voiceName: 'Leda' }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('content-type'), 'audio/wav');
    const wavBuf = Buffer.from(await okRes.arrayBuffer());
    assert.equal(wavBuf.toString('ascii', 0, 4), 'RIFF');
    assert.equal(calledWith.voiceName, 'Leda');
    assert.equal(calledWith.text, '따뜻한 가을날의 소나기입니다.');
  } finally {
    await new Promise((r) => server.close(r));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
