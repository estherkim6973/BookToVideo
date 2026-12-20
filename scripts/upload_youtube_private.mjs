#!/usr/bin/env node
/**
 * YouTube Data API v3 Private Uploader (Skeleton ESM Script)
 *
 * Defaults strictly to privacyStatus: 'private' so every uploaded video
 * can pass YouTube copyright/Content ID checks before going public.
 *
 * Keep OAuth credentials OUTSIDE Google Drive / BookToVideo:
 *   - %USERPROFILE%\.booktovideo\youtube_client_secret.json
 *   - %USERPROFILE%\.booktovideo\youtube_token.json
 *
 * Usage:
 *   node scripts/upload_youtube_private.mjs \
 *     --file path/to/video.mp4 \
 *     --title "Video Title" \
 *     --description "Video description" \
 *     --tags "tag1,tag2" \
 *     --srt path/to/subtitles.srt \
 *     --dry-run
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ALLOWED_PRIVACY = new Set(['private', 'unlisted', 'public']);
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
    categoryId: '22', // People & Blogs
    srt: '',
    privacy: 'private', // Always default to private
    dryRun: false,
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
YouTube Data API v3 Private Uploader (Skeleton)

Options:
  --file <path>         Path to MP4 video file (required)
  --title <text>        Video title (required)
  --description <text>  Video description
  --tags <a,b,c>        Comma-separated tags
  --category-id <id>    YouTube category ID (default: 22)
  --srt <path>          Optional SRT subtitle file path (for captions step)
  --privacy <status>    private | unlisted | public (default: private)
  --dry-run             Validate inputs and print upload payload without network calls
  -h, --help            Show this help message

Credential paths (kept outside Google Drive):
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

function validateFileExists(filePath, label) {
  if (!filePath) {
    throw new Error(`Missing required option for ${label}.`);
  }
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`${label} not found: ${resolved}`);
  }
  return resolved;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    printHelp();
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

  // Real upload path (skeleton — validate prerequisites before making API calls)
  validateFileExists(args.file, 'Video file (--file)');
  if (args.srt) {
    validateFileExists(args.srt, 'Subtitle file (--srt)');
  }

  if (!fs.existsSync(DEFAULT_CLIENT_SECRET_PATH)) {
    throw new Error(
      `OAuth client secret not found at ${DEFAULT_CLIENT_SECRET_PATH}. See YOUTUBE_UPLOAD_SETUP.md.`
    );
  }
  if (!fs.existsSync(DEFAULT_TOKEN_PATH)) {
    throw new Error(
      `OAuth token not found at ${DEFAULT_TOKEN_PATH}. Complete Desktop OAuth authorization first (see YOUTUBE_UPLOAD_SETUP.md).`
    );
  }

  // TODO: Implement OAuth2 token refresh + resumable upload to:
  //   POST https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status
  //   POST https://www.googleapis.com/upload/youtube/v3/captions?part=snippet (optional --srt)
  // Always keep privacyStatus defaulting to 'private'.
  throw new Error(
    'Live YouTube upload is not wired yet (skeleton mode). Run with --dry-run to preview the payload, and follow YOUTUBE_UPLOAD_SETUP.md to finish OAuth setup.'
  );
}

main().catch((err) => {
  console.error('[upload_youtube_private] Error:', err.message);
  process.exitCode = 1;
});
