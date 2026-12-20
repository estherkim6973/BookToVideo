import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  OAUTH_SCOPES,
  buildUploadMetadata,
  checkAuth,
  parseArgs,
  refreshAccessToken,
  runAuthFlow,
  runUpload,
  uploadCaptionSrt,
  uploadVideoResumable,
} from '../scripts/upload_youtube_private.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = path.resolve(__dirname, '..', 'scripts', 'upload_youtube_private.mjs');

function createSilentLogger() {
  const logs = [];
  const warns = [];
  return {
    logs,
    warns,
    log: (...args) => logs.push(args.join(' ')),
    warn: (...args) => warns.push(args.join(' ')),
    error: (...args) => warns.push(args.join(' ')),
  };
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseMultipartRelated(contentType, bodyBuffer) {
  const match = /boundary=([^\s;]+)/i.exec(contentType || '');
  assert.ok(match, `Expected multipart boundary in Content-Type: ${contentType}`);
  const boundary = match[1].replace(/^"|"$/g, '');
  const raw = bodyBuffer.toString('utf8');
  const delimiter = `--${boundary}`;
  const segments = raw.split(delimiter).slice(1, -1); // drop preamble and closing '--'
  return segments.map((segment) => {
    const trimmed = segment.replace(/^\r\n/, '').replace(/\r\n$/, '');
    const sepIndex = trimmed.indexOf('\r\n\r\n');
    assert.notEqual(sepIndex, -1, 'Expected header/body separator in multipart part');
    const headersText = trimmed.slice(0, sepIndex);
    const body = trimmed.slice(sepIndex + 4);
    const headers = {};
    for (const line of headersText.split('\r\n')) {
      const idx = line.indexOf(':');
      if (idx !== -1) {
        headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
      }
    }
    return { headers, body };
  });
}

function createMockYouTubeServer() {
  const state = {
    requests: [],
    tokenExchanges: [],
    sessionInits: [],
    videoUploads: [],
    captionUploads: [],
    putFailureStatuses: [],
    captionFailureStatus: null,
    nextVideoId: 'vid_abc123XYZ',
    nextAccessToken: 'ya29.refreshed-token-value',
    lastInitMetadata: null,
  };

  const reset = () => {
    state.requests.length = 0;
    state.tokenExchanges.length = 0;
    state.sessionInits.length = 0;
    state.videoUploads.length = 0;
    state.captionUploads.length = 0;
    state.putFailureStatuses = [];
    state.captionFailureStatus = null;
    state.nextVideoId = 'vid_abc123XYZ';
    state.nextAccessToken = 'ya29.refreshed-token-value';
    state.lastInitMetadata = null;
  };

  let baseUrl = '';

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', baseUrl || 'http://127.0.0.1');
    const rawBody = await readRequestBody(req);

    state.requests.push({
      method: req.method,
      path: reqUrl.pathname,
      query: Object.fromEntries(reqUrl.searchParams.entries()),
      headers: { ...req.headers },
      bodyLength: rawBody.length,
    });

    // 1. OAuth2 token endpoint (authorization_code & refresh_token)
    if (req.method === 'POST' && reqUrl.pathname === '/oauth/token') {
      const params = new URLSearchParams(rawBody.toString('utf8'));
      const entry = Object.fromEntries(params.entries());
      state.tokenExchanges.push(entry);

      if (entry.grant_type === 'refresh_token') {
        res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(
          JSON.stringify({
            access_token: state.nextAccessToken,
            expires_in: 3600,
            token_type: 'Bearer',
            scope: OAUTH_SCOPES.join(' '),
          })
        );
        return;
      }

      if (entry.grant_type === 'authorization_code') {
        res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(
          JSON.stringify({
            access_token: 'ya29.initial-auth-token',
            refresh_token: '1//initial-refresh-token',
            expires_in: 3600,
            token_type: 'Bearer',
            scope: OAUTH_SCOPES.join(' '),
          })
        );
        return;
      }

      res.writeHead(400, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end(JSON.stringify({ error: 'unsupported_grant_type' }));
      return;
    }

    // 2. YouTube Resumable Upload Session Initiation
    if (
      req.method === 'POST' &&
      reqUrl.pathname === '/upload/youtube/v3/videos' &&
      reqUrl.searchParams.get('uploadType') === 'resumable'
    ) {
      const metadata = JSON.parse(rawBody.toString('utf8'));
      state.lastInitMetadata = metadata;
      state.sessionInits.push({
        part: reqUrl.searchParams.get('part'),
        authorization: req.headers.authorization,
        contentType: req.headers['content-type'],
        uploadContentLength: req.headers['x-upload-content-length'],
        uploadContentType: req.headers['x-upload-content-type'],
        metadata,
      });

      const sessionLocation = `${baseUrl}/upload/session/sess_001`;
      res.writeHead(200, {
        Location: sessionLocation,
        'Content-Type': 'application/json',
        Connection: 'close',
      });
      res.end('');
      return;
    }

    // 3. YouTube Resumable Binary MP4 PUT
    if (req.method === 'PUT' && reqUrl.pathname === '/upload/session/sess_001') {
      state.videoUploads.push({
        authorization: req.headers.authorization,
        contentType: req.headers['content-type'],
        contentLength: req.headers['content-length'],
        bytes: rawBody,
      });

      if (state.putFailureStatuses.length > 0) {
        const failStatus = state.putFailureStatuses.shift();
        res.writeHead(failStatus, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(
          JSON.stringify({
            error: { code: failStatus, message: `Transient HTTP ${failStatus}` },
          })
        );
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end(
        JSON.stringify({
          kind: 'youtube#video',
          id: state.nextVideoId,
          snippet: state.lastInitMetadata?.snippet || { title: 'Untitled' },
          status: state.lastInitMetadata?.status || { privacyStatus: 'private' },
        })
      );
      return;
    }

    // 4. YouTube Multipart SRT Caption POST
    if (
      req.method === 'POST' &&
      reqUrl.pathname === '/upload/youtube/v3/captions' &&
      reqUrl.searchParams.get('uploadType') === 'multipart'
    ) {
      const parts = parseMultipartRelated(req.headers['content-type'], rawBody);
      const snippetJson = JSON.parse(parts[0].body);
      const srtText = parts[1].body;

      state.captionUploads.push({
        part: reqUrl.searchParams.get('part'),
        authorization: req.headers.authorization,
        contentType: req.headers['content-type'],
        metadata: snippetJson,
        srtText,
      });

      if (state.captionFailureStatus) {
        const code = state.captionFailureStatus;
        res.writeHead(code, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(
          JSON.stringify({
            error: {
              code,
              message: 'Request had insufficient authentication scopes (missing youtube.force-ssl).',
            },
          })
        );
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end(
        JSON.stringify({
          kind: 'youtube#caption',
          id: 'cap_ko_001',
          snippet: snippetJson.snippet,
        })
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json', Connection: 'close' });
    res.end(JSON.stringify({ error: `Unhandled route: ${req.method} ${req.url}` }));
  });

  return {
    state,
    reset,
    async start() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      return baseUrl;
    },
    async stop() {
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections?.();
      });
    },
  };
}

describe('YouTube Data API v3 Private Uploader', () => {
  const mock = createMockYouTubeServer();
  let mockBaseUrl = '';
  let tmpDir = '';
  let clientSecretPath = '';
  let tokenPath = '';
  let videoPath = '';
  let srtPath = '';
  let sampleVideoBytes;
  const sampleSrtContent =
    '1\n00:00:00,000 --> 00:00:03,200\n소녀는 개울가에서 물장난을 하고 있었다.\n\n' +
    '2\n00:00:03,300 --> 00:00:06,500\n황순원 「소나기」 감성 스토리텔링\n';

  before(async () => {
    mockBaseUrl = await mock.start();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'booktovideo-yt-test-'));

    // Synthetic binary MP4 payload including non-UTF8 bytes to verify exact streaming
    sampleVideoBytes = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]),
      Buffer.from([0xff, 0xfe, 0x00, 0x01, 0x80, 0x7f, 0xde, 0xad, 0xbe, 0xef]),
      Buffer.alloc(16 * 1024, 0x5a),
    ]);

    videoPath = path.join(tmpDir, 'sonagi_pilot.mp4');
    srtPath = path.join(tmpDir, 'subtitles_sonagi_pilot.srt');
    fs.writeFileSync(videoPath, sampleVideoBytes);
    fs.writeFileSync(srtPath, sampleSrtContent, 'utf8');
  });

  after(async () => {
    await mock.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    mock.reset();
    clientSecretPath = path.join(tmpDir, 'youtube_client_secret.json');
    tokenPath = path.join(tmpDir, 'youtube_token.json');

    fs.writeFileSync(
      clientSecretPath,
      JSON.stringify(
        {
          installed: {
            client_id: 'test-client-id.apps.googleusercontent.com',
            client_secret: 'test-client-secret',
            auth_uri: 'https://accounts.google.com/o/oauth2/auth',
            token_uri: 'https://oauth2.googleapis.com/token',
            redirect_uris: ['http://localhost'],
          },
        },
        null,
        2
      )
    );
  });

  it('parseArgs and buildUploadMetadata default strictly to privacyStatus "private"', () => {
    const args = parseArgs([
      '--file',
      '08_final_video/sonagi_pilot.mp4',
      '--title',
      '소나기 파일럿',
      '--description',
      '감성 요약',
      '--tags',
      '소나기, 황순원, , 북튜브',
      '--srt',
      '07_subtitles/subtitles_sonagi_pilot.srt',
    ]);
    assert.equal(args.privacy, 'private');
    assert.deepEqual(args.tags, ['소나기', '황순원', '북튜브']);
    assert.equal(args.auth, false);
    assert.equal(args.checkAuth, false);

    const metadata = buildUploadMetadata(args);
    assert.equal(metadata.status.privacyStatus, 'private');
    assert.equal(metadata.status.selfDeclaredMadeForKids, false);
    assert.equal(metadata.snippet.defaultLanguage, 'ko');
    assert.equal(metadata.snippet.categoryId, '22');

    assert.equal(parseArgs(['--auth']).auth, true);
    assert.equal(parseArgs(['--check-auth']).checkAuth, true);
    assert.throws(() => parseArgs(['--privacy', 'secret']), /Invalid --privacy/);
    assert.throws(() => parseArgs(['--bogus']), /Unknown argument/);
  });

  it('--dry-run makes zero network calls and preserves private default', async () => {
    const logger = createSilentLogger();
    const args = parseArgs([
      '--file',
      videoPath,
      '--title',
      '[소나기] 드라이런 테스트',
      '--srt',
      srtPath,
      '--dry-run',
    ]);

    const result = await runUpload(args, {
      clientSecretPath: path.join(tmpDir, 'does_not_exist_secret.json'),
      tokenPath: path.join(tmpDir, 'does_not_exist_token.json'),
      tokenUri: `${mockBaseUrl}/oauth/token`,
      uploadBase: `${mockBaseUrl}/upload/youtube/v3`,
      logger,
    });

    assert.equal(result.dryRun, true);
    assert.equal(result.metadata.status.privacyStatus, 'private');
    assert.equal(mock.state.requests.length, 0);
    assert.ok(logger.logs.some((line) => line.includes('No network calls were made')));
  });

  it('automatically refreshes expired token (or within 60s margin) and persists updated youtube_token.json', async () => {
    const now = 1_700_000_000_000;

    // 1. Token valid beyond 60s margin -> should NOT refresh
    fs.writeFileSync(
      tokenPath,
      JSON.stringify({
        access_token: 'ya29.still-valid',
        refresh_token: '1//my-refresh-token',
        expiry_date: now + 120_000,
      })
    );

    const validRes = await refreshAccessToken({
      clientSecretPath,
      tokenPath,
      tokenUri: `${mockBaseUrl}/oauth/token`,
      now,
    });
    assert.equal(validRes.refreshed, false);
    assert.equal(validRes.access_token, 'ya29.still-valid');
    assert.equal(mock.state.tokenExchanges.length, 0);

    // 2. Token within 60s expiry margin -> MUST refresh & persist
    fs.writeFileSync(
      tokenPath,
      JSON.stringify({
        access_token: 'ya29.expiring-soon',
        refresh_token: '1//my-refresh-token',
        expiry_date: now + 30_000,
      })
    );

    const refreshed = await refreshAccessToken({
      clientSecretPath,
      tokenPath,
      tokenUri: `${mockBaseUrl}/oauth/token`,
      now,
    });

    assert.equal(refreshed.refreshed, true);
    assert.equal(refreshed.access_token, 'ya29.refreshed-token-value');
    assert.equal(refreshed.refresh_token, '1//my-refresh-token');
    assert.equal(refreshed.expiry_date, now + 3600 * 1000);
    assert.equal(mock.state.tokenExchanges.length, 1);
    assert.equal(mock.state.tokenExchanges[0].grant_type, 'refresh_token');
    assert.equal(mock.state.tokenExchanges[0].refresh_token, '1//my-refresh-token');

    // Verify persisted file on disk
    const persisted = JSON.parse(fs.readFileSync(tokenPath, 'utf8'));
    assert.equal(persisted.access_token, 'ya29.refreshed-token-value');
    assert.equal(persisted.refresh_token, '1//my-refresh-token');
    assert.equal(persisted.expiry_date, now + 3600 * 1000);
    if (process.platform !== 'win32') {
      const mode = fs.statSync(tokenPath).mode & 0o777;
      assert.equal(mode, 0o600);
    }
  });

  it('performs full live private upload: refreshes expired token, streams exact MP4 bytes, uploads SRT caption, and returns video ID + URL', async () => {
    fs.writeFileSync(
      tokenPath,
      JSON.stringify({
        access_token: 'ya29.expired-old-token',
        refresh_token: '1//live-refresh-token',
        expiry_date: Date.now() - 60_000,
      })
    );

    const logger = createSilentLogger();
    const args = parseArgs([
      '--file',
      videoPath,
      '--title',
      '[소나기] 황순원 단편소설 감성 요약',
      '--description',
      '테스트 설명',
      '--tags',
      '소나기,황순원,한국문학',
      '--srt',
      srtPath,
    ]);

    const result = await runUpload(args, {
      clientSecretPath,
      tokenPath,
      tokenUri: `${mockBaseUrl}/oauth/token`,
      uploadBase: `${mockBaseUrl}/upload/youtube/v3`,
      retryDelayMs: 10,
      logger,
    });

    // Token refreshed
    assert.equal(result.refreshedToken, true);
    assert.equal(mock.state.tokenExchanges.length, 1);

    // Resumable session init checked
    assert.equal(mock.state.sessionInits.length, 1);
    const init = mock.state.sessionInits[0];
    assert.equal(init.part, 'snippet,status');
    assert.equal(init.authorization, 'Bearer ya29.refreshed-token-value');
    assert.equal(init.uploadContentType, 'video/mp4');
    assert.equal(init.uploadContentLength, String(sampleVideoBytes.length));
    assert.equal(init.metadata.status.privacyStatus, 'private');
    assert.equal(init.metadata.snippet.title, '[소나기] 황순원 단편소설 감성 요약');

    // Binary MP4 bytes streamed identically
    assert.equal(mock.state.videoUploads.length, 1);
    assert.ok(
      Buffer.compare(mock.state.videoUploads[0].bytes, sampleVideoBytes) === 0,
      'Uploaded MP4 bytes must match source file byte-for-byte'
    );

    // SRT caption uploaded via multipart/related
    assert.equal(mock.state.captionUploads.length, 1);
    const cap = mock.state.captionUploads[0];
    assert.equal(cap.part, 'snippet');
    assert.equal(cap.authorization, 'Bearer ya29.refreshed-token-value');
    assert.match(cap.contentType, /^multipart\/related;\s*boundary=/i);
    assert.deepEqual(cap.metadata, {
      snippet: {
        videoId: 'vid_abc123XYZ',
        language: 'ko',
        name: '한국어',
        isDraft: false,
      },
    });
    assert.equal(cap.srtText, sampleSrtContent);

    // Final return value
    assert.equal(result.dryRun, false);
    assert.equal(result.video.id, 'vid_abc123XYZ');
    assert.equal(result.video.snippet.title, '[소나기] 황순원 단편소설 감성 요약');
    assert.equal(result.video.status.privacyStatus, 'private');
    assert.equal(result.video.url, 'https://youtu.be/vid_abc123XYZ');
    assert.equal(result.caption.ok, true);
    assert.equal(result.caption.id, 'cap_ko_001');
  });

  it('retries MP4 PUT on 503 and 429 and still streams exact bytes', async () => {
    mock.state.putFailureStatuses = [503, 429];

    const video = await uploadVideoResumable({
      filePath: videoPath,
      metadata: buildUploadMetadata({ title: '재시도 테스트' }),
      accessToken: 'ya29.valid-token',
      uploadBase: `${mockBaseUrl}/upload/youtube/v3`,
      maxRetries: 3,
      retryDelayMs: 5,
    });

    assert.equal(mock.state.videoUploads.length, 3);
    assert.ok(Buffer.compare(mock.state.videoUploads[2].bytes, sampleVideoBytes) === 0);
    assert.equal(video.id, 'vid_abc123XYZ');
    assert.equal(video.url, 'https://youtu.be/vid_abc123XYZ');
  });

  it('logs a clear Korean warning on caption upload failure without failing video upload', async () => {
    fs.writeFileSync(
      tokenPath,
      JSON.stringify({
        access_token: 'ya29.valid-no-caption-scope',
        refresh_token: '1//refresh',
        expiry_date: Date.now() + 600_000,
      })
    );
    mock.state.captionFailureStatus = 403;

    const logger = createSilentLogger();
    const args = parseArgs([
      '--file',
      videoPath,
      '--title',
      '자막 권한 누락 테스트',
      '--srt',
      srtPath,
    ]);

    const result = await runUpload(args, {
      clientSecretPath,
      tokenPath,
      tokenUri: `${mockBaseUrl}/oauth/token`,
      uploadBase: `${mockBaseUrl}/upload/youtube/v3`,
      retryDelayMs: 5,
      logger,
    });

    assert.equal(result.video.id, 'vid_abc123XYZ');
    assert.equal(result.video.url, 'https://youtu.be/vid_abc123XYZ');
    assert.equal(result.caption.ok, false);
    assert.match(result.caption.error, /HTTP 403/);
    assert.ok(
      logger.warns.some((w) => w.includes('영상 업로드') && w.includes('자막(SRT) 업로드에 실패')),
      `Expected Korean warning about non-fatal caption failure, got: ${JSON.stringify(logger.warns)}`
    );
  });

  it('fails with clear Korean setup errors when credentials are missing', async () => {
    const missingSecret = path.join(tmpDir, 'nonexistent_secret.json');
    const missingToken = path.join(tmpDir, 'nonexistent_token.json');
    const args = parseArgs(['--file', videoPath, '--title', '인증 누락 테스트']);

    await assert.rejects(
      () =>
        runUpload(args, {
          clientSecretPath: missingSecret,
          tokenPath: missingToken,
          tokenUri: `${mockBaseUrl}/oauth/token`,
          uploadBase: `${mockBaseUrl}/upload/youtube/v3`,
        }),
      (err) => {
        assert.match(err.message, /클라이언트 시크릿/);
        assert.match(err.message, /YOUTUBE_UPLOAD_SETUP\.md/);
        return true;
      }
    );

    await assert.rejects(
      () =>
        runUpload(args, {
          clientSecretPath,
          tokenPath: missingToken,
          tokenUri: `${mockBaseUrl}/oauth/token`,
          uploadBase: `${mockBaseUrl}/upload/youtube/v3`,
        }),
      (err) => {
        assert.match(err.message, /OAuth 토큰 파일이 없습니다/);
        assert.match(err.message, /--auth/);
        return true;
      }
    );
  });

  it('completes interactive --auth loopback flow, validates CSRF state, saves 0600 token, and passes --check-auth', async () => {
    const authTokenPath = path.join(tmpDir, 'nested_creds', 'youtube_token.json');
    const logger = createSilentLogger();

    // 1. CSRF state mismatch is rejected
    await assert.rejects(
      () =>
        runAuthFlow({
          clientSecretPath,
          tokenPath: authTokenPath,
          tokenUri: `${mockBaseUrl}/oauth/token`,
          timeoutMs: 5000,
          logger,
          onAuthUrl: async (_authUrl, { redirectUri }) => {
            const resp = await fetch(`${redirectUri}?code=abc&state=wrong-state`);
            assert.equal(resp.status, 400);
          },
        }),
      /state 불일치/
    );

    // 2. Valid OAuth2 loopback login exchanges code & saves token
    let capturedAuthUrl = '';
    const authResult = await runAuthFlow({
      clientSecretPath,
      tokenPath: authTokenPath,
      tokenUri: `${mockBaseUrl}/oauth/token`,
      timeoutMs: 5000,
      logger,
      onAuthUrl: async (authUrl, { redirectUri, state }) => {
        capturedAuthUrl = authUrl;
        const resp = await fetch(
          `${redirectUri}?code=mock-auth-code-42&state=${encodeURIComponent(state)}`
        );
        assert.equal(resp.status, 200);
      },
    });

    const parsedAuth = new URL(capturedAuthUrl);
    assert.equal(parsedAuth.searchParams.get('access_type'), 'offline');
    assert.equal(parsedAuth.searchParams.get('prompt'), 'consent');
    assert.equal(parsedAuth.searchParams.get('response_type'), 'code');
    assert.ok(parsedAuth.searchParams.get('state'));
    const requestedScopes = (parsedAuth.searchParams.get('scope') || '').split(' ');
    assert.ok(requestedScopes.includes('https://www.googleapis.com/auth/youtube.upload'));
    assert.ok(requestedScopes.includes('https://www.googleapis.com/auth/youtube.force-ssl'));

    assert.equal(authResult.token.access_token, 'ya29.initial-auth-token');
    assert.equal(authResult.token.refresh_token, '1//initial-refresh-token');
    assert.ok(fs.existsSync(authTokenPath));
    if (process.platform !== 'win32') {
      const mode = fs.statSync(authTokenPath).mode & 0o777;
      assert.equal(mode, 0o600);
    }

    // 3. --check-auth verifies refresh_token works without uploading
    const checkLogger = createSilentLogger();
    const checkResult = await checkAuth({
      clientSecretPath,
      tokenPath: authTokenPath,
      tokenUri: `${mockBaseUrl}/oauth/token`,
      logger: checkLogger,
    });
    assert.equal(checkResult.ok, true);
    assert.equal(checkResult.clientType, 'installed');
    assert.equal(checkResult.hasUploadScope, true);
    assert.equal(checkResult.hasCaptionScope, true);
    assert.equal(mock.state.sessionInits.length, 0);

    // 4. Also supports "web" client_secret key format
    const webSecretPath = path.join(tmpDir, 'web_client_secret.json');
    fs.writeFileSync(
      webSecretPath,
      JSON.stringify({
        web: {
          client_id: 'web-client-id.apps.googleusercontent.com',
          client_secret: 'web-client-secret',
          auth_uri: 'https://accounts.google.com/o/oauth2/auth',
          token_uri: 'https://oauth2.googleapis.com/token',
        },
      })
    );
    const webCheck = await checkAuth({
      clientSecretPath: webSecretPath,
      tokenPath: authTokenPath,
      tokenUri: `${mockBaseUrl}/oauth/token`,
      logger: createSilentLogger(),
    });
    assert.equal(webCheck.ok, true);
    assert.equal(webCheck.clientType, 'web');
  });

  it('works end-to-end via CLI with env overrides (YOUTUBE_TOKEN_URI & YOUTUBE_UPLOAD_BASE)', async () => {
    fs.writeFileSync(
      tokenPath,
      JSON.stringify({
        access_token: 'ya29.expired-cli-token',
        refresh_token: '1//cli-refresh-token',
        expiry_date: Date.now() - 5000,
      })
    );

    const env = {
      ...process.env,
      YOUTUBE_CLIENT_SECRET_PATH: clientSecretPath,
      YOUTUBE_TOKEN_PATH: tokenPath,
      YOUTUBE_TOKEN_URI: `${mockBaseUrl}/oauth/token`,
      YOUTUBE_UPLOAD_BASE: `${mockBaseUrl}/upload/youtube/v3`,
    };

    const { stdout: checkOut } = await execFileAsync(
      process.execPath,
      [SCRIPT_PATH, '--check-auth'],
      { env }
    );
    assert.match(checkOut, /인증 상태 확인 \(OK\)/);

    const { stdout: uploadOut } = await execFileAsync(
      process.execPath,
      [
        SCRIPT_PATH,
        '--file',
        videoPath,
        '--title',
        'CLI 통합 테스트',
        '--srt',
        srtPath,
      ],
      { env }
    );
    assert.match(uploadOut, /https:\/\/youtu\.be\/vid_abc123XYZ/);
    assert.match(uploadOut, /자막 업로드 완료/);
    assert.equal(mock.state.videoUploads.length, 1);
    assert.equal(mock.state.captionUploads.length, 1);

    // Direct helper export sanity check for uploadCaptionSrt
    const capRes = await uploadCaptionSrt({
      videoId: 'vid_direct_99',
      srtPath,
      accessToken: 'ya29.direct',
      uploadBase: `${mockBaseUrl}/upload/youtube/v3`,
    });
    assert.equal(capRes.id, 'cap_ko_001');
  });
});
