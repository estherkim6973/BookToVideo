#!/usr/bin/env node
/**
 * YouTube Data API v3 Private Uploader (Zero-dependency ESM)
 *
 * Defaults strictly to privacyStatus: 'private' so every uploaded video
 * can pass YouTube copyright/Content ID checks before going public.
 *
 * Keep OAuth credentials OUTSIDE Google Drive / BookToVideo:
 *   - %USERPROFILE%\.booktovideo\youtube_client_secret.json
 *   - %USERPROFILE%\.booktovideo\youtube_token.json
 *
 * Modes:
 *   --dry-run      Preview payload with zero network calls
 *   --auth-only    Run one-time Desktop OAuth2 loopback consent and save token
 *   (default)      Refresh token if needed, upload MP4 via resumable upload,
 *                  and optionally upload SRT caption track
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { exec } from 'node:child_process';

const ALLOWED_PRIVACY = new Set(['private', 'unlisted', 'public']);
const OAUTH_SCOPE = 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.force-ssl';
const DEFAULT_CREDENTIALS_DIR = path.join(os.homedir(), '.booktovideo');
const DEFAULT_CLIENT_SECRET_PATH =
  process.env.YOUTUBE_CLIENT_SECRET_PATH ||
  path.join(DEFAULT_CREDENTIALS_DIR, 'youtube_client_secret.json');
const DEFAULT_TOKEN_PATH =
  process.env.YOUTUBE_TOKEN_PATH ||
  path.join(DEFAULT_CREDENTIALS_DIR, 'youtube_token.json');

function parseArgs(argv) {
  const args = {
    file: '',
    title: '',
    description: '',
    tags: [],
    categoryId: '22',
    srt: '',
    privacy: 'private',
    dryRun: false,
    authOnly: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case '--file':
        args.file = argv[++i] ?? '';
        break;
      case '--title':
        args.title = argv[++i] ?? '';
        break;
      case '--description':
        args.description = argv[++i] ?? '';
        break;
      case '--tags':
        args.tags = (argv[++i] ?? '').split(',').map((t) => t.trim()).filter(Boolean);
        break;
      case '--category-id':
        args.categoryId = argv[++i] ?? '22';
        break;
      case '--srt':
        args.srt = argv[++i] ?? '';
        break;
      case '--privacy': {
        const value = (argv[++i] ?? 'private').toLowerCase();
        if (!ALLOWED_PRIVACY.has(value)) {
          throw new Error(`Invalid --privacy value "${value}". Allowed: private, unlisted, public.`);
        }
        args.privacy = value;
        break;
      }
      case '--dry-run':
        args.dryRun = true;
        break;
      case '--auth-only':
        args.authOnly = true;
        break;
      case '-h':
      case '--help':
        args.help = true;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

function printHelp() {
  console.log(`
YouTube Data API v3 Private Uploader

Options:
  --file <path>         Path to MP4 video file
  --title <text>        Video title
  --description <text>  Video description
  --tags <a,b,c>        Comma-separated tags
  --category-id <id>    YouTube category ID (default: 22)
  --srt <path>          Optional SRT subtitle file path (captions upload)
  --privacy <status>    private | unlisted | public (default: private)
  --dry-run             Validate inputs and print payload without network calls
  --auth-only           Run one-time Desktop OAuth2 consent and save token
  -h, --help            Show this help message

Credential paths (outside Google Drive):
  Client secret: ${DEFAULT_CLIENT_SECRET_PATH}
  OAuth token:   ${DEFAULT_TOKEN_PATH}
`);
}

function buildUploadMetadata(args) {
  return {
    snippet: {
      title: args.title,
      description: args.description,
      tags: args.tags,
      categoryId: args.categoryId,
      defaultLanguage: 'ko',
      defaultAudioLanguage: 'ko',
    },
    status: {
      privacyStatus: args.privacy || 'private',
      selfDeclaredMadeForKids: false,
    },
  };
}

function readClientSecret() {
  if (!fs.existsSync(DEFAULT_CLIENT_SECRET_PATH)) {
    throw new Error(`OAuth client secret not found at ${DEFAULT_CLIENT_SECRET_PATH}. See YOUTUBE_UPLOAD_SETUP.md.`);
  }
  const raw = JSON.parse(fs.readFileSync(DEFAULT_CLIENT_SECRET_PATH, 'utf8'));
  const cfg = raw.installed || raw.web;
  if (!cfg?.client_id || !cfg?.client_secret) {
    throw new Error('Invalid youtube_client_secret.json format (expected installed.client_id / client_secret).');
  }
  return cfg;
}

async function authorizeAndSaveToken() {
  const client = readClientSecret();
  let redirectUri = '';
  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      const authCode = u.searchParams.get('code');
      const err = u.searchParams.get('error');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (authCode) {
        res.end('<h2>YouTube 인증 완료! 이 창을 닫아 주세요.</h2>');
        server.close(() => resolve(authCode));
      } else {
        res.end(`<h2>인증 실패: ${err || 'code 없음'}</h2>`);
        server.close(() => reject(new Error(`OAuth failed: ${err || 'missing code'}`)));
      }
    });
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      redirectUri = `http://127.0.0.1:${port}`;
      const authUrl =
        'https://accounts.google.com/o/oauth2/v2/auth?' +
        new URLSearchParams({
          client_id: client.client_id,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: OAUTH_SCOPE,
          access_type: 'offline',
          prompt: 'consent',
        }).toString();
      console.log('브라우저에서 YouTube 권한 승인을 완료해 주세요.');
      console.log(authUrl);
      if (process.platform === 'win32') {
        exec(`start "" "${authUrl}"`);
      }
    });
    server.on('error', reject);
  });

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: client.client_id,
      client_secret: client.client_secret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  if (!tokenRes.ok) {
    throw new Error(`OAuth token exchange failed (${tokenRes.status}): ${await tokenRes.text()}`);
  }
  const token = await tokenRes.json();
  token.expires_at = Date.now() + (Number(token.expires_in || 3600) - 60) * 1000;
  await fsp.mkdir(path.dirname(DEFAULT_TOKEN_PATH), { recursive: true });
  await fsp.writeFile(DEFAULT_TOKEN_PATH, JSON.stringify(token, null, 2), 'utf8');
  console.log(`OAuth 토큰 저장 완료: ${DEFAULT_TOKEN_PATH}`);
  return token;
}

async function getValidAccessToken() {
  const client = readClientSecret();
  if (!fs.existsSync(DEFAULT_TOKEN_PATH)) {
    throw new Error(
      `OAuth token not found at ${DEFAULT_TOKEN_PATH}. Run: node scripts/upload_youtube_private.mjs --auth-only`
    );
  }
  const token = JSON.parse(await fsp.readFile(DEFAULT_TOKEN_PATH, 'utf8'));
  if (token.access_token && token.expires_at && Date.now() < token.expires_at) {
    return token.access_token;
  }
  if (!token.refresh_token) {
    throw new Error('Stored OAuth token has no refresh_token. Re-run with --auth-only.');
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: client.client_id,
      client_secret: client.client_secret,
      refresh_token: token.refresh_token,
      grant_type: 'refresh_token',
    }),
  });
  if (!res.ok) {
    throw new Error(`OAuth token refresh failed (${res.status}): ${await res.text()}`);
  }
  const refreshed = await res.json();
  const updated = {
    ...token,
    access_token: refreshed.access_token,
    expires_in: refreshed.expires_in,
    expires_at: Date.now() + (Number(refreshed.expires_in || 3600) - 60) * 1000,
  };
  await fsp.writeFile(DEFAULT_TOKEN_PATH, JSON.stringify(updated, null, 2), 'utf8');
  return updated.access_token;
}

async function uploadResumableVideo({ accessToken, videoPath, metadata }) {
  const stat = await fsp.stat(videoPath);
  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(stat.size),
        'X-Upload-Content-Type': 'video/mp4',
      },
      body: JSON.stringify(metadata),
    }
  );
  if (!initRes.ok) {
    throw new Error(`Resumable upload init failed (${initRes.status}): ${await initRes.text()}`);
  }
  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) {
    throw new Error('YouTube did not return a resumable upload Location header.');
  }

  const videoBytes = await fsp.readFile(videoPath);
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'video/mp4',
      'Content-Length': String(stat.size),
    },
    body: videoBytes,
  });
  if (!putRes.ok) {
    throw new Error(`Video upload PUT failed (${putRes.status}): ${await putRes.text()}`);
  }
  return await putRes.json();
}

async function uploadCaptionTrack({ accessToken, videoId, srtPath, name = '한국어' }) {
  const boundary = `btv_${Date.now()}`;
  const srtContent = await fsp.readFile(srtPath, 'utf8');
  const snippetJson = JSON.stringify({
    snippet: { videoId, language: 'ko', name, isDraft: false },
  });

  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${snippetJson}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/x-subrip; charset=UTF-8\r\n\r\n` +
    `${srtContent}\r\n` +
    `--${boundary}--`;

  const res = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/captions?uploadType=multipart&part=snippet',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );
  if (!res.ok) {
    throw new Error(`Caption upload failed (${res.status}): ${await res.text()}`);
  }
  return await res.json();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  if (args.authOnly) {
    await authorizeAndSaveToken();
    return;
  }

  if (!args.file || !args.title) {
    printHelp();
    process.exitCode = 1;
    return;
  }

  const metadata = buildUploadMetadata(args);
  const resolvedVideo = path.resolve(args.file);
  const videoExists = fs.existsSync(resolvedVideo);
  const videoSize = videoExists ? fs.statSync(resolvedVideo).size : null;
  const resolvedSrt = args.srt ? path.resolve(args.srt) : null;
  const srtExists = resolvedSrt ? fs.existsSync(resolvedSrt) : false;

  if (args.dryRun) {
    console.log('=== DRY RUN: YouTube Upload Preview ===');
    console.log('Video file:     ', resolvedVideo, videoExists ? `(${videoSize} bytes)` : '(not found yet)');
    if (resolvedSrt) {
      console.log('Subtitle file:  ', resolvedSrt, srtExists ? '(found)' : '(not found yet)');
    }
    console.log('Client secret:  ', DEFAULT_CLIENT_SECRET_PATH, fs.existsSync(DEFAULT_CLIENT_SECRET_PATH) ? '(present)' : '(missing)');
    console.log('OAuth token:    ', DEFAULT_TOKEN_PATH, fs.existsSync(DEFAULT_TOKEN_PATH) ? '(present)' : '(missing)');
    console.log('Privacy status: ', metadata.status.privacyStatus);
    console.log('Metadata payload:');
    console.log(JSON.stringify(metadata, null, 2));
    console.log('\nDry run complete. No network calls were made.');
    return;
  }

  if (!videoExists) {
    throw new Error(`Video file (--file) not found: ${resolvedVideo}`);
  }

  const accessToken = await getValidAccessToken();
  console.log(`[YouTube] 업로드 시작 (${metadata.status.privacyStatus}): ${resolvedVideo}`);
  const result = await uploadResumableVideo({ accessToken, videoPath: resolvedVideo, metadata });
  const videoId = result.id;
  console.log(`[YouTube] 영상 업로드 완료! ID: ${videoId} (https://youtu.be/${videoId})`);

  if (resolvedSrt && srtExists) {
    console.log(`[YouTube] 한글 자막(SRT) 업로드 중...`);
    await uploadCaptionTrack({ accessToken, videoId, srtPath: resolvedSrt });
    console.log(`[YouTube] 자막 업로드 완료.`);
  }
}

main().catch((err) => {
  console.error('[upload_youtube_private] Error:', err.message);
  process.exitCode = 1;
});
