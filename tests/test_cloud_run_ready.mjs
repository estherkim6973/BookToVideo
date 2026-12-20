import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudioServer } from '../web/server.mjs';
import {
  buildGcsUploadUrl,
  buildGcsObjectUrl,
  buildGcsListUrl,
  uploadFileToGcs,
  listGcsObjects,
} from '../scripts/cloud_storage_sync.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('Dockerfile and .gcloudignore are Cloud Run ready with FFmpeg, Poppler, and secret exclusions', async () => {
  const dockerfile = await fs.readFile(path.join(ROOT, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /FROM node:22/);
  assert.match(dockerfile, /\bffmpeg\b/);
  assert.match(dockerfile, /\bpoppler-utils\b/);
  assert.match(dockerfile, /EXPOSE 8080/);
  assert.match(dockerfile, /CMD \["node", "web\/server\.mjs"\]/);

  const gcloudignore = await fs.readFile(path.join(ROOT, '.gcloudignore'), 'utf8');
  assert.match(gcloudignore, /\.git\//);
  assert.match(gcloudignore, /\.env/);
  assert.match(gcloudignore, /client_secret\*\.json/);
  assert.match(gcloudignore, /docs_site\//);
});

test('web/server.mjs exposes /healthz and Cloud Run metadata in /api/status', async () => {
  const server = createStudioServer({
    rootDir: ROOT,
    envOptions: {
      ignoreHomeEnv: true,
      env: {
        GOOGLE_CLOUD_PROJECT: 'gen-lang-client-0117686963',
        BOOKTOVIDEO_GCS_BUCKET: 'btv-media-bucket',
      },
    },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${base}/healthz`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);

    const statusRes = await fetch(`${base}/api/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.environment.gcpProject, 'gen-lang-client-0117686963');
    assert.equal(statusJson.environment.gcsBucket, 'btv-media-bucket');
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('cloud_storage_sync builds valid GCS REST URLs and handles dry-run + mocked uploads/listings', async () => {
  assert.equal(
    buildGcsUploadUrl('btv-bucket', 'sonagi/photoreal/01.jpg'),
    'https://storage.googleapis.com/upload/storage/v1/b/btv-bucket/o?uploadType=media&name=sonagi%2Fphotoreal%2F01.jpg'
  );
  assert.equal(
    buildGcsObjectUrl('btv-bucket', 'sonagi/photoreal/01.jpg'),
    'https://storage.googleapis.com/storage/v1/b/btv-bucket/o/sonagi%2Fphotoreal%2F01.jpg?alt=media'
  );
  assert.match(buildGcsListUrl('btv-bucket', 'sonagi/'), /prefix=sonagi%2F/);

  const sampleFile = path.join(ROOT, 'web', 'assets', 'sonagi_photo_01.jpg');
  const dry = await uploadFileToGcs({
    bucket: 'btv-bucket',
    filePath: sampleFile,
    objectName: 'sonagi/photoreal/01.jpg',
    dryRun: true,
  });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.gsUri, 'gs://btv-bucket/sonagi/photoreal/01.jpg');
  assert.ok(dry.bytes > 50_000);

  let seenProject = '';
  const liveUpload = await uploadFileToGcs(
    { bucket: 'btv-bucket', filePath: sampleFile, objectName: 'sonagi/photoreal/01.jpg', project: 'test-proj' },
    {
      tokenProvider: async () => 'fake-token',
      fetchImpl: async (_url, init) => {
        seenProject = init.headers['X-Goog-User-Project'];
        assert.equal(init.headers['Content-Type'], 'image/jpeg');
        return { ok: true, json: async () => ({ name: 'sonagi/photoreal/01.jpg', size: String(init.body.length) }) };
      },
    }
  );
  assert.equal(liveUpload.ok, true);
  assert.equal(seenProject, 'test-proj');

  const listed = await listGcsObjects(
    { bucket: 'btv-bucket', prefix: 'sonagi/' },
    {
      tokenProvider: async () => 'fake-token',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ items: [{ name: 'sonagi/photoreal/01.jpg', size: '12345', updated: '2026-12-20T00:00:00Z' }] }),
      }),
    }
  );
  assert.equal(listed.items.length, 1);
  assert.equal(listed.items[0].gsUri, 'gs://btv-bucket/sonagi/photoreal/01.jpg');
});
