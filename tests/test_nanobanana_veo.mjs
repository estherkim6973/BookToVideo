import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  resolveBackendConfig,
  buildNanoBananaPayload,
  stylizeBookImages,
} from '../scripts/stylize_photoreal_nanobanana.mjs';
import {
  estimateVeoCostUsd,
  buildVeoRequestBody,
  generateVeoClipsForBook,
} from '../scripts/generate_veo_clips.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('all 5 Nano Banana 35mm photorealistic Sonagi stills exist in web/assets/', async () => {
  for (let i = 1; i <= 5; i++) {
    const file = path.join(ROOT, 'web', 'assets', `sonagi_photo_0${i}.jpg`);
    const st = await fs.stat(file);
    assert.ok(st.size > 50_000, `sonagi_photo_0${i}.jpg should be a real high-res image`);
  }
});

test('stylize_photoreal_nanobanana resolves Vertex AI vs Gemini API backends and runs dry-run + mocked Vertex AI call', async () => {
  const vertexCfg = resolveBackendConfig({
    backend: 'auto',
    project: 'gen-lang-client-0117686963',
    location: 'global',
    env: {},
  });
  assert.equal(vertexCfg.backend, 'vertex');
  assert.match(vertexCfg.endpoint, /^https:\/\/aiplatform\.googleapis\.com\/v1\/projects\/gen-lang-client-0117686963\//);

  const geminiCfg = resolveBackendConfig({
    backend: 'auto',
    env: { GEMINI_API_KEY: 'test_key_123' },
  });
  assert.equal(geminiCfg.backend, 'gemini');
  assert.match(geminiCfg.endpoint, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\//);

  const payload = buildNanoBananaPayload({
    prompt: 'Make photoreal',
    sourceBase64: 'AAA=',
    referenceBase64: 'BBB=',
  });
  assert.equal(payload.contents[0].parts.length, 3);

  const dry = await stylizeBookImages({ book: 'sonagi', dryRun: true, maxImages: 2 }, { rootDir: ROOT });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.items.length, 2);
  assert.ok(dry.estimatedCostUsd > 0);

  const tmpOut = await fs.mkdtemp(path.join(os.tmpdir(), 'btv-nb-'));
  let seenHeaderProject = '';
  let seenAuth = '';
  const fakeImg = Buffer.alloc(6000, 0xab).toString('base64');
  const mockFetch = async (_url, init) => {
    seenHeaderProject = init.headers['X-Goog-User-Project'];
    seenAuth = init.headers.Authorization;
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/jpeg', data: fakeImg } }] } }],
      }),
    };
  };

  try {
    const live = await stylizeBookImages(
      { book: 'sonagi', backend: 'vertex', project: 'test-proj-123', maxImages: 1, outDir: tmpOut, force: true },
      { rootDir: ROOT, fetchImpl: mockFetch, tokenProvider: async () => 'fake-access-token' }
    );
    assert.equal(live.items[0].status, 'generated');
    assert.equal(seenHeaderProject, 'test-proj-123');
    assert.equal(seenAuth, 'Bearer fake-access-token');
    const manifestRaw = await fs.readFile(path.join(tmpOut, 'photoreal_manifest.json'), 'utf8');
    assert.equal(JSON.parse(manifestRaw).items.length, 1);
  } finally {
    await fs.rm(tmpOut, { recursive: true, force: true });
  }
});

test('generate_veo_clips uses frugal 1-clip 4s defaults, enforces budget-cap hard stop, and polls mocked Vertex AI Veo LRO', async () => {
  assert.equal(estimateVeoCostUsd({ clipCount: 1, durationSec: 4, model: 'veo-3.1-fast-generate-001' }), 0.6);
  const reqBody = buildVeoRequestBody({ prompt: 'Rain falls softly', imageBase64: 'CCC=', durationSec: 4 });
  assert.equal(reqBody.instances[0].image.bytesBase64Encoded, 'CCC=');
  assert.equal(reqBody.parameters.durationSeconds, 4);

  // Frugal defaults: 1 clip x 4s = $0.60
  const dry = await generateVeoClipsForBook(
    { book: 'sonagi', source: 'photoreal', dryRun: true },
    { rootDir: ROOT }
  );
  assert.equal(dry.dryRun, true);
  assert.equal(dry.clips.length, 1);
  assert.equal(dry.durationSec, 4);
  assert.match(dry.clips[0].image, /sonagi_photo_01\.jpg$/);
  assert.equal(dry.estimatedCostUsd, 0.6);

  // Hard-stop budget guardrail refuses live calls exceeding budgetCapUsd ($2.00 default)
  await assert.rejects(
    () =>
      generateVeoClipsForBook(
        { book: 'sonagi', source: 'photoreal', project: 'test-veo-proj', maxClips: 4, durationSec: 6, budgetCapUsd: 2.0 },
        { rootDir: ROOT, fetchImpl: () => { throw new Error('must not call network when over budget cap'); } }
      ),
    /크레딧 안전장치/
  );

  const tmpOut = await fs.mkdtemp(path.join(os.tmpdir(), 'btv-veo-'));
  let calls = 0;
  const fakeMp4 = Buffer.alloc(60_000, 0x22).toString('base64');
  const mockFetch = async (url, init) => {
    calls++;
    assert.equal(init.headers['X-Goog-User-Project'], 'test-veo-proj');
    if (url.endsWith(':predictLongRunning')) {
      return { ok: true, json: async () => ({ name: 'projects/test-veo-proj/locations/us-central1/operations/op-1' }) };
    }
    if (url.endsWith(':fetchPredictOperation')) {
      if (calls === 2) return { ok: true, json: async () => ({ done: false }) };
      return { ok: true, json: async () => ({ done: true, response: { videos: [{ bytesBase64Encoded: fakeMp4 }] } }) };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const live = await generateVeoClipsForBook(
      { book: 'sonagi', source: 'photoreal', project: 'test-veo-proj', maxClips: 1, durationSec: 4, outDir: tmpOut, force: true },
      { rootDir: ROOT, fetchImpl: mockFetch, tokenProvider: async () => 'fake-token', pollIntervalMs: 1 }
    );
    assert.equal(live.clips[0].status, 'generated');
    assert.equal(calls, 3);
    const clipStat = await fs.stat(live.clips[0].output);
    assert.equal(clipStat.size, 60_000);
  } finally {
    await fs.rm(tmpOut, { recursive: true, force: true });
  }
});
