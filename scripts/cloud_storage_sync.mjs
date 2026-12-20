#!/usr/bin/env node
/**
 * BookToVideo — Zero-Dependency Google Cloud Storage (GCS) Media Sync
 *
 * Persists raw book photos, Nano Banana photoreal stills, Veo 3.1 MP4 clips,
 * Gemini TTS audio, and finished videos in Google Cloud Storage so Cloud Run
 * stays stateless and your local 8GB RAM PC never fills up or hits Drive sync locks.
 *
 * Auth priority:
 *   1. CLOUDSDK_AUTH_ACCESS_TOKEN (injected env)
 *   2. Cloud Run / GCE Metadata Server (automatic on Cloud Run!)
 *   3. gcloud auth print-access-token --quiet (local / remote devbox)
 *
 * Usage:
 *   node scripts/cloud_storage_sync.mjs upload --bucket my-btv-bucket --file web/assets/sonagi_photo_01.jpg --object sonagi/photoreal/01.jpg --dry-run
 *   node scripts/cloud_storage_sync.mjs list --bucket my-btv-bucket --prefix sonagi/ --dry-run
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { ROOT, loadBookToVideoEnv } from './book_registry.mjs';

const execFileAsync = promisify(execFile);

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.srt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

export function guessContentType(filePath) {
  return MIME_BY_EXT[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

export function buildGcsUploadUrl(bucket, objectName) {
  const cleanBucket = encodeURIComponent(String(bucket || '').replace(/^gs:\/\//, '').trim());
  const cleanObject = encodeURIComponent(String(objectName || '').replace(/^\/+/, '').trim());
  if (!cleanBucket || !cleanObject) {
    throw new Error('GCS bucket과 object 경로가 모두 필요합니다.');
  }
  return `https://storage.googleapis.com/upload/storage/v1/b/${cleanBucket}/o?uploadType=media&name=${cleanObject}`;
}

export function buildGcsObjectUrl(bucket, objectName) {
  const cleanBucket = encodeURIComponent(String(bucket || '').replace(/^gs:\/\//, '').trim());
  const cleanObject = encodeURIComponent(String(objectName || '').replace(/^\/+/, '').trim());
  if (!cleanBucket || !cleanObject) {
    throw new Error('GCS bucket과 object 경로가 모두 필요합니다.');
  }
  return `https://storage.googleapis.com/storage/v1/b/${cleanBucket}/o/${cleanObject}?alt=media`;
}

export function buildGcsListUrl(bucket, prefix = '', maxResults = 50) {
  const cleanBucket = encodeURIComponent(String(bucket || '').replace(/^gs:\/\//, '').trim());
  if (!cleanBucket) throw new Error('GCS bucket 이름이 필요합니다.');
  const params = new URLSearchParams({ maxResults: String(maxResults) });
  if (prefix) params.set('prefix', prefix);
  return `https://storage.googleapis.com/storage/v1/b/${cleanBucket}/o?${params.toString()}`;
}

export async function getCloudAccessToken({ fetchImpl = fetch } = {}) {
  if (process.env.CLOUDSDK_AUTH_ACCESS_TOKEN) {
    return process.env.CLOUDSDK_AUTH_ACCESS_TOKEN.trim();
  }
  // 1) Cloud Run / GCE Metadata server
  if (process.env.K_SERVICE || process.env.GCE_METADATA_HOST) {
    const res = await fetchImpl(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      { headers: { 'Metadata-Flavor': 'Google' } }
    );
    if (res.ok) {
      const json = await res.json();
      if (json.access_token) return json.access_token;
    }
  }
  // 2) gcloud CLI token fallback
  const { stdout } = await execFileAsync('gcloud', ['auth', 'print-access-token', '--quiet']);
  const token = stdout.trim();
  if (!token) throw new Error('Google Cloud 액세스 토큰을 얻을 수 없습니다.');
  return token;
}

export async function uploadFileToGcs(
  { bucket, filePath, objectName, project = '', dryRun = false },
  { fetchImpl = fetch, tokenProvider = getCloudAccessToken } = {}
) {
  const url = buildGcsUploadUrl(bucket, objectName);
  const contentType = guessContentType(filePath);
  const st = await fs.stat(filePath);

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      bucket,
      objectName,
      gsUri: `gs://${bucket}/${objectName}`,
      bytes: st.size,
      contentType,
      url,
    };
  }

  const token = await tokenProvider();
  const data = await fs.readFile(filePath);
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': contentType,
  };
  if (project) headers['X-Goog-User-Project'] = project;

  const res = await fetchImpl(url, { method: 'POST', headers, body: data });
  if (!res.ok) {
    throw new Error(`GCS 업로드 오류 (${res.status}): ${(await res.text().catch(() => '')).slice(0, 300)}`);
  }
  const meta = await res.json();
  return {
    ok: true,
    dryRun: false,
    bucket,
    objectName: meta.name || objectName,
    gsUri: `gs://${bucket}/${meta.name || objectName}`,
    bytes: Number(meta.size || data.length),
    contentType,
  };
}

export async function listGcsObjects(
  { bucket, prefix = '', maxResults = 50, project = '', dryRun = false },
  { fetchImpl = fetch, tokenProvider = getCloudAccessToken } = {}
) {
  const url = buildGcsListUrl(bucket, prefix, maxResults);
  if (dryRun) {
    return { ok: true, dryRun: true, bucket, prefix, url, items: [] };
  }
  const token = await tokenProvider();
  const headers = { Authorization: `Bearer ${token}` };
  if (project) headers['X-Goog-User-Project'] = project;

  const res = await fetchImpl(url, { method: 'GET', headers });
  if (!res.ok) {
    throw new Error(`GCS 목록 조회 오류 (${res.status}): ${(await res.text().catch(() => '')).slice(0, 300)}`);
  }
  const json = await res.json();
  return {
    ok: true,
    dryRun: false,
    bucket,
    prefix,
    items: (json.items || []).map((it) => ({
      name: it.name,
      size: Number(it.size || 0),
      updated: it.updated,
      gsUri: `gs://${bucket}/${it.name}`,
    })),
  };
}

function parseCli(argv) {
  const cmd = argv[0] || 'help';
  const opts = { cmd, bucket: '', file: '', object: '', prefix: '', project: '', dryRun: false };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--bucket' && argv[i + 1]) opts.bucket = argv[++i];
    else if (a === '--file' && argv[i + 1]) opts.file = argv[++i];
    else if (a === '--object' && argv[i + 1]) opts.object = argv[++i];
    else if (a === '--prefix' && argv[i + 1]) opts.prefix = argv[++i];
    else if (a === '--project' && argv[i + 1]) opts.project = argv[++i];
    else if (a === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

async function main() {
  const env = await loadBookToVideoEnv(ROOT);
  const opts = parseCli(process.argv.slice(2));
  const bucket = opts.bucket || env.BOOKTOVIDEO_GCS_BUCKET || '';
  const project = opts.project || env.GOOGLE_CLOUD_PROJECT || '';

  if (opts.cmd === 'upload') {
    const filePath = path.resolve(ROOT, opts.file);
    const objectName = opts.object || path.basename(filePath);
    const out = await uploadFileToGcs({ bucket, filePath, objectName, project, dryRun: opts.dryRun });
    console.log(JSON.stringify(out, null, 2));
  } else if (opts.cmd === 'list') {
    const out = await listGcsObjects({ bucket, prefix: opts.prefix, project, dryRun: opts.dryRun });
    console.log(JSON.stringify(out, null, 2));
  } else {
    console.log(`BookToVideo GCS 동기화 유틸리티
사용법:
  node scripts/cloud_storage_sync.mjs upload --bucket <BUCKET> --file <LOCAL_PATH> --object <GCS_PATH> [--dry-run]
  node scripts/cloud_storage_sync.mjs list --bucket <BUCKET> [--prefix sonagi/] [--dry-run]`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[GCS 오류]', err.message);
    process.exit(1);
  });
}
