#!/usr/bin/env node
/**
 * YouTube Data API v3 Private Uploader (Node.js 22 ESM, zero external deps)
 *
 * Defaults strictly to privacyStatus: 'private' so every uploaded video
 * can pass YouTube copyright/Content ID checks before going public.
 *
 * Keep OAuth credentials OUTSIDE Google Drive / BookToVideo:
 *   - ~/.booktovideo/youtube_client_secret.json
 *   - ~/.booktovideo/youtube_token.json
 *
 * Usage:
 *   node scripts/upload_youtube_private.mjs --auth
 *   node scripts/upload_youtube_private.mjs --check-auth
 *   node scripts/upload_youtube_private.mjs \
 *     --file 08_final_video/sonagi_pilot.mp4 \
 *     --title "Video Title" \
 *     --description "Video description" \
 *     --tags "tag1,tag2" \
 *     --srt 07_subtitles/subtitles_sonagi_pilot.srt \
 *     --dry-run
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

export const ALLOWED_PRIVACY = new Set(['private', 'unlisted', 'public']);
export const OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.force-ssl',
];
export const DEFAULT_AUTH_URI = 'https://accounts.google.com/o/oauth2/auth';
export const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
export const DEFAULT_UPLOAD_BASE = 'https://www.googleapis.com/upload/youtube/v3';

const EXPIRY_SAFETY_MARGIN_MS = 60_000;
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

export function getDefaultCredentialsDir() {
  return path.join(os.homedir(), '.booktovideo');
}

export function getClientSecretPath() {
  return (
    process.env.YOUTUBE_CLIENT_SECRET_PATH ||
    path.join(getDefaultCredentialsDir(), 'youtube_client_secret.json')
  );
}

export function getTokenPath() {
  return (
    process.env.YOUTUBE_TOKEN_PATH ||
    path.join(getDefaultCredentialsDir(), 'youtube_token.json')
  );
}

export function getUploadBase() {
  return (process.env.YOUTUBE_UPLOAD_BASE || DEFAULT_UPLOAD_BASE).replace(/\/+$/, '');
}

export function parseArgs(argv) {
  const args = {
    file: '',
    title: '',
    description: '',
    tags: [],
    categoryId: '22', // People & Blogs
    srt: '',
    privacy: 'private', // Always default to private
    dryRun: false,
    auth: false,
    checkAuth: false,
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
        args.tags = (argv[++i] ?? '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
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
          throw new Error(
            `Invalid --privacy value "${value}". Allowed: private, unlisted, public.`
          );
        }
        args.privacy = value;
        break;
      }
      case '--dry-run':
        args.dryRun = true;
        break;
      case '--auth':
        args.auth = true;
        break;
      case '--check-auth':
        args.checkAuth = true;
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

export function printHelp() {
  console.log(`
YouTube Data API v3 Private Uploader

Usage:
  node scripts/upload_youtube_private.mjs --auth
  node scripts/upload_youtube_private.mjs --check-auth
  node scripts/upload_youtube_private.mjs --file <video.mp4> --title "<제목>" [options]

Options:
  --auth                Interactive Desktop OAuth2 login (saves youtube_token.json)
  --check-auth          Verify client_secret, token, and refresh_token without uploading
  --file <path>         Path to MP4 video file (required for upload)
  --title <text>        Video title (required for upload)
  --description <text>  Video description
  --tags <a,b,c>        Comma-separated tags
  --category-id <id>    YouTube category ID (default: 22)
  --srt <path>          Optional SRT subtitle file path (uploads Korean captions)
  --privacy <status>    private | unlisted | public (default: private)
  --dry-run             Validate inputs and print upload payload without network calls
  -h, --help            Show this help message

Credential paths (kept outside Google Drive):
  Client secret: ${getClientSecretPath()}
  OAuth token:   ${getTokenPath()}
`);
}

export function buildUploadMetadata(args) {
  const privacy = (args.privacy || 'private').toLowerCase();
  if (!ALLOWED_PRIVACY.has(privacy)) {
    throw new Error(
      `Invalid --privacy value "${privacy}". Allowed: private, unlisted, public.`
    );
  }
  return {
    snippet: {
      title: args.title,
      description: args.description ?? '',
      tags: Array.isArray(args.tags) ? args.tags : [],
      categoryId: args.categoryId || '22',
      defaultLanguage: 'ko',
      defaultAudioLanguage: 'ko',
    },
    status: {
      privacyStatus: privacy,
      selfDeclaredMadeForKids: false,
    },
  };
}

function validateFileExists(filePath, label) {
  if (!filePath) {
    throw new Error(`필수 옵션이 누락되었습니다: ${label}`);
  }
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`${label} 파일을 찾을 수 없습니다: ${resolved}`);
  }
  return resolved;
}

function normalizeClientSecret(raw, sourceLabel = 'client_secret') {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`유효하지 않은 OAuth 클라이언트 시크릿 형식입니다 (${sourceLabel}).`);
  }
  if (raw.clientId && raw.clientSecret) {
    return {
      clientId: raw.clientId,
      clientSecret: raw.clientSecret,
      authUri: raw.authUri || DEFAULT_AUTH_URI,
      tokenUri: raw.tokenUri || DEFAULT_TOKEN_URI,
      redirectUris: Array.isArray(raw.redirectUris) ? raw.redirectUris : [],
      clientType: raw.clientType || 'installed',
    };
  }
  const section = raw.installed || raw.web || raw;
  if (!section || !section.client_id || !section.client_secret) {
    throw new Error(
      `OAuth 클라이언트 시크릿에 client_id 또는 client_secret이 없습니다 (${sourceLabel}). ` +
        `Google Cloud Console에서 '데스크톱 앱(Desktop app)' OAuth JSON을 다시 다운로드하세요. (YOUTUBE_UPLOAD_SETUP.md 참고)`
    );
  }
  return {
    clientId: section.client_id,
    clientSecret: section.client_secret,
    authUri: section.auth_uri || DEFAULT_AUTH_URI,
    tokenUri: section.token_uri || DEFAULT_TOKEN_URI,
    redirectUris: Array.isArray(section.redirect_uris) ? section.redirect_uris : [],
    clientType: raw.installed ? 'installed' : raw.web ? 'web' : 'unknown',
  };
}

export function loadClientSecret(clientSecretPath = getClientSecretPath()) {
  const resolved = path.resolve(clientSecretPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(
      `OAuth 클라이언트 시크릿 파일이 없습니다: ${resolved}\n` +
        `Google Cloud Console에서 데스크톱 앱 OAuth JSON을 다운로드해 위 경로에 저장하세요. (자세한 안내: YOUTUBE_UPLOAD_SETUP.md)`
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  } catch (err) {
    throw new Error(
      `OAuth 클라이언트 시크릿 JSON 파싱 실패 (${resolved}): ${err.message}`
    );
  }
  return normalizeClientSecret(parsed, resolved);
}

export function loadToken(tokenPath = getTokenPath()) {
  const resolved = path.resolve(tokenPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(
      `OAuth 토큰 파일이 없습니다: ${resolved}\n` +
        `먼저 'node scripts/upload_youtube_private.mjs --auth'를 실행해 Google 계정 인증을 완료하세요. (자세한 안내: YOUTUBE_UPLOAD_SETUP.md)`
    );
  }
  try {
    return JSON.parse(fs.readFileSync(resolved, 'utf8'));
  } catch (err) {
    throw new Error(`OAuth 토큰 JSON 파싱 실패 (${resolved}): ${err.message}`);
  }
}

export function saveToken(tokenPath, tokenData) {
  const resolved = path.resolve(tokenPath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      // Best-effort permission hardening on POSIX
    }
  }
  fs.writeFileSync(resolved, `${JSON.stringify(tokenData, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(resolved, 0o600);
    } catch {
      // Best-effort permission hardening on POSIX
    }
  }
  return resolved;
}

function resolveTokenUri(explicitTokenUri, clientConfig) {
  return (
    explicitTokenUri ||
    process.env.YOUTUBE_TOKEN_URI ||
    clientConfig?.tokenUri ||
    DEFAULT_TOKEN_URI
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeRetryDelay(res, baseDelayMs, attempt) {
  const retryAfter = res?.headers?.get?.('retry-after');
  if (retryAfter && /^\d+$/.test(retryAfter.trim())) {
    return Math.min(Number(retryAfter.trim()) * 1000, 30_000);
  }
  return baseDelayMs * 2 ** (attempt - 1);
}

async function parseJsonSafe(res) {
  const text = await res.text();
  if (!text) return { data: null, text: '' };
  try {
    return { data: JSON.parse(text), text };
  } catch {
    return { data: null, text };
  }
}

function formatApiError(prefix, status, data, rawText) {
  const apiMsg =
    data?.error?.message ||
    data?.error_description ||
    (typeof data?.error === 'string' ? data.error : '') ||
    rawText?.slice(0, 400) ||
    'Unknown error';
  return `${prefix} (HTTP ${status}): ${apiMsg}`;
}

function safeEqualStrings(a, b) {
  const bufA = Buffer.from(String(a ?? ''), 'utf8');
  const bufB = Buffer.from(String(b ?? ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Ensures a valid OAuth2 access token.
 * Checks expiry_date with a 60s safety margin; automatically refreshes via
 * refresh_token against token_uri (overridable via process.env.YOUTUBE_TOKEN_URI)
 * and persists the updated token to tokenPath.
 */
export async function refreshAccessToken({
  clientSecret,
  token,
  clientSecretPath = getClientSecretPath(),
  tokenPath = getTokenPath(),
  tokenUri,
  forceRefresh = false,
  now = Date.now(),
  fetchImpl = fetch,
} = {}) {
  const clientConfig = clientSecret
    ? normalizeClientSecret(clientSecret)
    : loadClientSecret(clientSecretPath);
  const currentToken = token ? { ...token } : loadToken(tokenPath);

  const hasValidAccessToken =
    typeof currentToken.access_token === 'string' &&
    currentToken.access_token.length > 0 &&
    typeof currentToken.expiry_date === 'number' &&
    Number.isFinite(currentToken.expiry_date) &&
    currentToken.expiry_date > now + EXPIRY_SAFETY_MARGIN_MS;

  if (!forceRefresh && hasValidAccessToken) {
    return { ...currentToken, refreshed: false };
  }

  if (!currentToken.refresh_token) {
    throw new Error(
      `OAuth 토큰에 refresh_token이 없어 자동 갱신할 수 없습니다. ` +
        `'node scripts/upload_youtube_private.mjs --auth'를 실행해 다시 인증하세요.`
    );
  }

  const effectiveTokenUri = resolveTokenUri(tokenUri, clientConfig);
  const body = new URLSearchParams({
    client_id: clientConfig.clientId,
    client_secret: clientConfig.clientSecret,
    refresh_token: currentToken.refresh_token,
    grant_type: 'refresh_token',
  });

  const res = await fetchImpl(effectiveTokenUri, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
  });

  const { data, text } = await parseJsonSafe(res);
  if (!res.ok || !data?.access_token) {
    const errCode = data?.error;
    if (errCode === 'invalid_grant') {
      throw new Error(
        `OAuth 리프레시 토큰이 만료되었거나 취소되었습니다 (invalid_grant). ` +
          `'node scripts/upload_youtube_private.mjs --auth'로 다시 로그인하세요.`
      );
    }
    throw new Error(formatApiError('OAuth 액세스 토큰 갱신 실패', res.status, data, text));
  }

  const expiresInSec =
    data.expires_in != null && Number.isFinite(Number(data.expires_in))
      ? Number(data.expires_in)
      : null;

  const updatedToken = {
    ...currentToken,
    ...data,
    refresh_token: data.refresh_token || currentToken.refresh_token,
    token_type: data.token_type || currentToken.token_type || 'Bearer',
    expiry_date:
      expiresInSec !== null
        ? now + expiresInSec * 1000
        : data.expiry_date ?? currentToken.expiry_date,
    updated_at: new Date(now).toISOString(),
  };

  if (tokenPath) {
    saveToken(tokenPath, updatedToken);
  }

  return { ...updatedToken, refreshed: true };
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Interactive Desktop OAuth2 login flow via temporary 127.0.0.1 loopback server.
 */
export async function runAuthFlow({
  clientSecretPath = getClientSecretPath(),
  tokenPath = getTokenPath(),
  tokenUri,
  timeoutMs = 5 * 60 * 1000,
  onAuthUrl,
  fetchImpl = fetch,
  logger = console,
} = {}) {
  const clientConfig = loadClientSecret(clientSecretPath);
  const effectiveTokenUri = resolveTokenUri(tokenUri, clientConfig);
  const state = crypto.randomBytes(24).toString('hex');

  return new Promise((resolve, reject) => {
    let settled = false;
    let redirectUri = '';
    let timer = null;

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      server.close(() => {
        if (err) reject(err);
        else resolve(value);
      });
      server.closeIdleConnections?.();
    };

    const sendHtml = (res, statusCode, title, message) => {
      const html = `<!doctype html>
<html lang="ko">
<head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body style="font-family:sans-serif;max-width:560px;margin:48px auto;line-height:1.6;">
  <h2>${escapeHtml(title)}</h2>
  <p>${escapeHtml(message)}</p>
</body>
</html>`;
      res.writeHead(statusCode, {
        'Content-Type': 'text/html; charset=utf-8',
        Connection: 'close',
      });
      res.end(html);
    };

    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', redirectUri || 'http://127.0.0.1');
        if (reqUrl.pathname === '/favicon.ico') {
          res.writeHead(204, { Connection: 'close' });
          res.end();
          return;
        }
        if (reqUrl.pathname !== '/oauth2callback' && reqUrl.pathname !== '/') {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
          res.end('Not Found');
          return;
        }

        const oauthError = reqUrl.searchParams.get('error');
        if (oauthError) {
          sendHtml(
            res,
            400,
            'YouTube OAuth 인증 취소/실패',
            `Google 인증 오류: ${oauthError}. 터미널로 돌아가 다시 시도하세요.`
          );
          finish(new Error(`Google OAuth 인증이 거부되었습니다: ${oauthError}`));
          return;
        }

        const returnedState = reqUrl.searchParams.get('state');
        if (!safeEqualStrings(returnedState, state)) {
          sendHtml(
            res,
            400,
            '보안 검증 실패 (state 불일치)',
            'CSRF state 토큰이 일치하지 않습니다. 터미널에서 --auth를 다시 실행하세요.'
          );
          finish(new Error('OAuth callback state 불일치 (CSRF 검증 실패).'));
          return;
        }

        const code = reqUrl.searchParams.get('code');
        if (!code) {
          sendHtml(
            res,
            400,
            '인증 코드 누락',
            '응답에 authorization code가 없습니다. 터미널에서 다시 시도하세요.'
          );
          finish(new Error('OAuth callback에 code 파라미터가 없습니다.'));
          return;
        }

        const tokenBody = new URLSearchParams({
          code,
          client_id: clientConfig.clientId,
          client_secret: clientConfig.clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        });

        const tokenRes = await fetchImpl(effectiveTokenUri, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: tokenBody.toString(),
        });

        const { data, text } = await parseJsonSafe(tokenRes);
        if (!tokenRes.ok || !data?.access_token) {
          const msg = formatApiError('OAuth 토큰 교환 실패', tokenRes.status, data, text);
          sendHtml(res, 500, 'OAuth 토큰 교환 실패', '터미널의 오류 메시지를 확인하세요.');
          finish(new Error(msg));
          return;
        }

        const now = Date.now();
        const expiresInSec =
          data.expires_in != null && Number.isFinite(Number(data.expires_in))
            ? Number(data.expires_in)
            : null;
        const tokenData = {
          ...data,
          token_type: data.token_type || 'Bearer',
          expiry_date: expiresInSec !== null ? now + expiresInSec * 1000 : undefined,
          obtained_at: new Date(now).toISOString(),
        };

        const savedPath = saveToken(tokenPath, tokenData);

        sendHtml(
          res,
          200,
          'YouTube OAuth 인증 완료!',
          '토큰이 안전하게 로컬에 저장되었습니다. 이제 이 브라우저 탭을 닫고 터미널로 돌아가세요.'
        );

        logger.log('\n[완료] YouTube OAuth 토큰이 저장되었습니다:', savedPath);
        if (!tokenData.refresh_token) {
          logger.warn(
            '[경고] Google 응답에 refresh_token이 포함되지 않았습니다. ' +
              'Google 계정 보안 설정에서 앱 권한을 해제한 뒤 --auth를 다시 실행하세요.'
          );
        }
        finish(null, { token: tokenData, tokenPath: savedPath });
      } catch (err) {
        sendHtml(res, 500, '인증 처리 중 오류', '터미널의 오류 로그를 확인하세요.');
        finish(err);
      }
    });

    server.on('error', (err) => finish(err));

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        finish(new Error('로컬 OAuth 콜백 서버 포트를 확인할 수 없습니다.'));
        return;
      }

      redirectUri = `http://127.0.0.1:${addr.port}/oauth2callback`;
      const authUrl = new URL(clientConfig.authUri || DEFAULT_AUTH_URI);
      authUrl.searchParams.set('client_id', clientConfig.clientId);
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', OAUTH_SCOPES.join(' '));
      authUrl.searchParams.set('access_type', 'offline');
      authUrl.searchParams.set('prompt', 'consent');
      authUrl.searchParams.set('state', state);

      const authUrlStr = authUrl.toString();
      logger.log('=== YouTube OAuth2 데스크톱 인증 시작 ===');
      logger.log('1. 아래 URL을 브라우저에 붙여 넣어 YouTube 업로드 계정으로 로그인·동의하세요:\n');
      logger.log(authUrlStr);
      logger.log(`\n2. 로컬 콜백 서버 대기 중: ${redirectUri}`);
      logger.log(`3. 인증 완료 시 토큰 저장 경로 (Google Drive 외부): ${path.resolve(tokenPath)}`);

      if (typeof onAuthUrl === 'function') {
        Promise.resolve(onAuthUrl(authUrlStr, { redirectUri, state, port: addr.port })).catch(
          (cbErr) => finish(cbErr)
        );
      }

      timer = setTimeout(() => {
        finish(
          new Error(
            `OAuth 인증 대기 시간(${Math.round(timeoutMs / 1000)}초)이 초과되었습니다. --auth를 다시 실행하세요.`
          )
        );
      }, timeoutMs);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }
    });
  });
}

/**
 * Validates that client_secret and token exist and that refresh_token works
 * without uploading any video.
 */
export async function checkAuth({
  clientSecretPath = getClientSecretPath(),
  tokenPath = getTokenPath(),
  tokenUri,
  fetchImpl = fetch,
  logger = console,
} = {}) {
  const resolvedSecret = path.resolve(clientSecretPath);
  const resolvedToken = path.resolve(tokenPath);

  const clientConfig = loadClientSecret(resolvedSecret);
  const token = loadToken(resolvedToken);
  const refreshed = await refreshAccessToken({
    clientSecret: clientConfig,
    token,
    tokenPath: resolvedToken,
    tokenUri,
    forceRefresh: true,
    fetchImpl,
  });

  const scopes = String(refreshed.scope || '')
    .split(/\s+/)
    .filter(Boolean);
  const hasUploadScope = scopes.includes('https://www.googleapis.com/auth/youtube.upload');
  const hasCaptionScope = scopes.includes('https://www.googleapis.com/auth/youtube.force-ssl');

  logger.log('=== YouTube OAuth 인증 상태 확인 (OK) ===');
  logger.log('Client secret: ', resolvedSecret, `(${clientConfig.clientType})`);
  logger.log('OAuth token:   ', resolvedToken, '(refresh_token 정상 검증 완료)');
  if (refreshed.expiry_date) {
    logger.log('Token expiry:  ', new Date(refreshed.expiry_date).toISOString());
  }
  if (scopes.length > 0) {
    logger.log('Upload scope:  ', hasUploadScope ? 'OK' : 'MISSING (youtube.upload)');
    logger.log(
      'Caption scope: ',
      hasCaptionScope ? 'OK' : 'MISSING (youtube.force-ssl — 자막 업로드 시 --auth 재인증 권장)'
    );
  }

  return {
    ok: true,
    clientSecretPath: resolvedSecret,
    tokenPath: resolvedToken,
    clientType: clientConfig.clientType,
    expiryDate: refreshed.expiry_date ?? null,
    scopes,
    hasUploadScope,
    hasCaptionScope,
  };
}

/**
 * YouTube Data API v3 Resumable Video Upload.
 * Step 1: Initiate upload session -> read Location header.
 * Step 2: Stream/PUT MP4 bytes with retry on 5xx / 429 / transient network error.
 */
export async function uploadVideoResumable({
  filePath,
  metadata,
  accessToken,
  uploadBase = getUploadBase(),
  maxRetries = 3,
  retryDelayMs = 1000,
  fetchImpl = fetch,
}) {
  const resolvedFile = validateFileExists(filePath, '영상 파일 (--file)');
  const fileSize = fs.statSync(resolvedFile).size;
  if (fileSize <= 0) {
    throw new Error(`영상 파일이 비어 있습니다 (0 bytes): ${resolvedFile}`);
  }
  if (!accessToken) {
    throw new Error('YouTube 업로드에 필요한 accessToken이 비어 있습니다.');
  }

  const safeMetadata = {
    ...metadata,
    status: {
      ...metadata?.status,
      privacyStatus: metadata?.status?.privacyStatus || 'private',
    },
  };

  const base = (uploadBase || DEFAULT_UPLOAD_BASE).replace(/\/+$/, '');
  const initUrl = `${base}/videos?uploadType=resumable&part=snippet,status`;

  // Step 1: Initiate resumable upload session
  let initRes;
  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    try {
      initRes = await fetchImpl(initUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Length': String(fileSize),
          'X-Upload-Content-Type': 'video/mp4',
        },
        body: JSON.stringify(safeMetadata),
      });
    } catch (netErr) {
      if (attempt <= maxRetries) {
        await sleep(retryDelayMs * 2 ** (attempt - 1));
        continue;
      }
      throw new Error(`YouTube 업로드 세션 초기화 네트워크 오류: ${netErr.message}`);
    }

    if (RETRYABLE_STATUSES.has(initRes.status) && attempt <= maxRetries) {
      await initRes.text().catch(() => '');
      await sleep(computeRetryDelay(initRes, retryDelayMs, attempt));
      continue;
    }
    break;
  }

  if (!initRes.ok) {
    const { data, text } = await parseJsonSafe(initRes);
    throw new Error(formatApiError('YouTube 업로드 세션 초기화 실패', initRes.status, data, text));
  }

  const locationHeader = initRes.headers.get('location');
  if (!locationHeader) {
    throw new Error('YouTube 업로드 세션 응답에 Location 헤더가 없습니다.');
  }
  // Consume any residual body from init response
  await initRes.text().catch(() => '');

  const uploadUrl = new URL(locationHeader, initUrl).toString();

  // Step 2: Stream/PUT MP4 bytes with retry on 5xx / 429
  let uploadRes;
  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    const stream = Readable.toWeb(fs.createReadStream(resolvedFile));
    try {
      uploadRes = await fetchImpl(uploadUrl, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'video/mp4',
          'Content-Length': String(fileSize),
        },
        body: stream,
        duplex: 'half',
      });
    } catch (netErr) {
      if (attempt <= maxRetries) {
        await sleep(retryDelayMs * 2 ** (attempt - 1));
        continue;
      }
      throw new Error(`YouTube MP4 바이너리 업로드 네트워크 오류: ${netErr.message}`);
    }

    if (RETRYABLE_STATUSES.has(uploadRes.status) && attempt <= maxRetries) {
      await uploadRes.text().catch(() => '');
      await sleep(computeRetryDelay(uploadRes, retryDelayMs, attempt));
      continue;
    }
    break;
  }

  const { data: videoData, text: videoText } = await parseJsonSafe(uploadRes);
  if (!uploadRes.ok) {
    throw new Error(
      formatApiError('YouTube MP4 바이너리 업로드 실패', uploadRes.status, videoData, videoText)
    );
  }
  if (!videoData || !videoData.id) {
    throw new Error(
      `YouTube 업로드 응답에서 영상 ID를 확인할 수 없습니다: ${videoText.slice(0, 300)}`
    );
  }

  return {
    ...videoData,
    id: videoData.id,
    snippet: videoData.snippet || safeMetadata.snippet,
    status: videoData.status || safeMetadata.status,
    url: `https://youtu.be/${videoData.id}`,
  };
}

/**
 * Uploads an SRT subtitle file to YouTube Data API v3 via multipart/related.
 * POST ${uploadBase}/captions?uploadType=multipart&part=snippet
 */
export async function uploadCaptionSrt({
  videoId,
  srtPath,
  accessToken,
  language = 'ko',
  name = '한국어',
  isDraft = false,
  uploadBase = getUploadBase(),
  maxRetries = 2,
  retryDelayMs = 1000,
  fetchImpl = fetch,
}) {
  if (!videoId) {
    throw new Error('자막 업로드에 필요한 videoId가 비어 있습니다.');
  }
  if (!accessToken) {
    throw new Error('자막 업로드에 필요한 accessToken이 비어 있습니다.');
  }
  const resolvedSrt = validateFileExists(srtPath, '자막 파일 (--srt)');
  const srtBuffer = fs.readFileSync(resolvedSrt);

  const boundary = `booktovideo_caption_${crypto.randomBytes(12).toString('hex')}`;
  const metadataJson = JSON.stringify({
    snippet: {
      videoId,
      language,
      name,
      isDraft,
    },
  });

  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${metadataJson}\r\n` +
        `--${boundary}\r\n` +
        `Content-Type: application/x-subrip; charset=UTF-8\r\n\r\n`,
      'utf8'
    ),
    srtBuffer,
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
  ]);

  const base = (uploadBase || DEFAULT_UPLOAD_BASE).replace(/\/+$/, '');
  const captionUrl = `${base}/captions?uploadType=multipart&part=snippet`;

  let res;
  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    try {
      res = await fetchImpl(captionUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
          'Content-Length': String(body.length),
        },
        body,
      });
    } catch (netErr) {
      if (attempt <= maxRetries) {
        await sleep(retryDelayMs * 2 ** (attempt - 1));
        continue;
      }
      throw new Error(`YouTube 자막 업로드 네트워크 오류: ${netErr.message}`);
    }

    if (RETRYABLE_STATUSES.has(res.status) && attempt <= maxRetries) {
      await res.text().catch(() => '');
      await sleep(computeRetryDelay(res, retryDelayMs, attempt));
      continue;
    }
    break;
  }

  const { data, text } = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(formatApiError('YouTube 자막(SRT) 업로드 실패', res.status, data, text));
  }

  return data || { ok: true };
}

/**
 * Full upload orchestrator supporting --dry-run, automatic OAuth2 token refresh,
 * resumable MP4 upload, and optional non-fatal SRT caption upload.
 */
export async function runUpload(
  args,
  {
    clientSecretPath = getClientSecretPath(),
    tokenPath = getTokenPath(),
    tokenUri,
    uploadBase = getUploadBase(),
    maxRetries = 3,
    retryDelayMs = 1000,
    fetchImpl = fetch,
    logger = console,
  } = {}
) {
  if (!args?.file || !args?.title) {
    throw new Error('필수 옵션 --file 과 --title 을 모두 지정해야 합니다.');
  }

  const metadata = buildUploadMetadata(args);
  const resolvedVideo = path.resolve(args.file);
  const videoExists = fs.existsSync(resolvedVideo);
  const videoSize = videoExists ? fs.statSync(resolvedVideo).size : null;
  const resolvedSrt = args.srt ? path.resolve(args.srt) : null;
  const srtExists = resolvedSrt ? fs.existsSync(resolvedSrt) : false;

  if (args.dryRun) {
    logger.log('=== DRY RUN: YouTube Upload Preview ===');
    logger.log(
      'Video file:     ',
      resolvedVideo,
      videoExists ? `(${videoSize} bytes)` : '(not found yet)'
    );
    if (resolvedSrt) {
      logger.log('Subtitle file:  ', resolvedSrt, srtExists ? '(found)' : '(not found yet)');
    }
    logger.log(
      'Client secret:  ',
      clientSecretPath,
      fs.existsSync(clientSecretPath) ? '(present)' : '(missing)'
    );
    logger.log(
      'OAuth token:    ',
      tokenPath,
      fs.existsSync(tokenPath) ? '(present)' : '(missing)'
    );
    logger.log('Privacy status: ', metadata.status.privacyStatus);
    logger.log('Metadata payload:');
    logger.log(JSON.stringify(metadata, null, 2));
    logger.log('\nDry run complete. No network calls were made.');
    return {
      dryRun: true,
      file: resolvedVideo,
      srt: resolvedSrt,
      metadata,
      video: null,
      caption: null,
    };
  }

  // Validate inputs and credentials before making API calls
  validateFileExists(args.file, '영상 파일 (--file)');
  if (args.srt) {
    validateFileExists(args.srt, '자막 파일 (--srt)');
  }

  const token = await refreshAccessToken({
    clientSecretPath,
    tokenPath,
    tokenUri,
    fetchImpl,
  });

  logger.log(
    `[업로드 시작] ${resolvedVideo} (${videoSize} bytes, privacy=${metadata.status.privacyStatus})`
  );

  const video = await uploadVideoResumable({
    filePath: resolvedVideo,
    metadata,
    accessToken: token.access_token,
    uploadBase,
    maxRetries,
    retryDelayMs,
    fetchImpl,
  });

  logger.log('=== YouTube 업로드 완료 ===');
  logger.log('Video ID:       ', video.id);
  logger.log('Title:          ', video.snippet?.title || metadata.snippet.title);
  logger.log('Privacy status: ', video.status?.privacyStatus || metadata.status.privacyStatus);
  logger.log('Watch URL:      ', video.url);
  logger.log('Studio URL:     ', `https://studio.youtube.com/video/${video.id}/edit`);

  let captionResult = null;
  if (resolvedSrt && fs.existsSync(resolvedSrt)) {
    try {
      const captionData = await uploadCaptionSrt({
        videoId: video.id,
        srtPath: resolvedSrt,
        accessToken: token.access_token,
        uploadBase,
        maxRetries: Math.min(maxRetries, 2),
        retryDelayMs,
        fetchImpl,
      });
      captionResult = {
        ok: true,
        id: captionData?.id ?? null,
        data: captionData,
      };
      logger.log(
        `[자막 업로드 완료] ${resolvedSrt}` +
          (captionData?.id ? ` (captionId: ${captionData.id})` : '')
      );
    } catch (captionErr) {
      captionResult = {
        ok: false,
        error: captionErr.message,
      };
      logger.warn(
        `[경고] 영상 업로드(${video.url})는 성공했지만 자막(SRT) 업로드에 실패했습니다: ${captionErr.message}\n` +
          `       OAuth 인증 시 'youtube.force-ssl' 권한이 누락되었을 수 있습니다. ` +
          `'node scripts/upload_youtube_private.mjs --auth'로 재인증하거나 YouTube 스튜디오에서 자막을 수동 업로드하세요.`
      );
    }
  }

  return {
    dryRun: false,
    refreshedToken: Boolean(token.refreshed),
    file: resolvedVideo,
    srt: resolvedSrt,
    metadata,
    video,
    caption: captionResult,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    printHelp();
    return;
  }

  if (args.auth) {
    await runAuthFlow();
    return;
  }

  if (args.checkAuth) {
    await checkAuth();
    return;
  }

  if (!args.file || !args.title) {
    printHelp();
    process.exitCode = 1;
    return;
  }

  await runUpload(args);
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    return (
      fs.realpathSync(fileURLToPath(import.meta.url)) ===
      fs.realpathSync(path.resolve(process.argv[1]))
    );
  } catch {
    return (
      path.resolve(fileURLToPath(import.meta.url)) ===
      path.resolve(process.argv[1])
    );
  }
}

if (isDirectExecution()) {
  main().catch((err) => {
    console.error('[upload_youtube_private] 오류:', err.message);
    process.exitCode = 1;
  });
}
