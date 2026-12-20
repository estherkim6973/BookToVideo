#!/usr/bin/env node
/**
 * BookToVideo Dynamic Book Registry & Drive-Separated Path Resolver
 *
 * Zero external dependencies — Node.js 22 ESM built-ins only.
 *
 * Features:
 *   - Loads configured books from <ROOT>/books.json
 *   - Auto-discovers unlisted 02_ocr_text/NN_<name>/ folders with zero code edits
 *   - Supports Google Drive separation via BOOKTOVIDEO_RAW_DIR / BOOKTOVIDEO_FINAL_DIR
 *     from process.env or ~/.booktovideo.env
 *   - CLI: list | discover | add
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');

const VALID_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const RESERVED_IDS = new Set(['all', 'list', 'discover', 'add', 'help']);
const NUMBERED_OCR_DIR_RE = /^(\d{2,})_(.+)$/;
const CLOUD_DRIVE_PATH_RE =
  /(?:^|[\\/])(?:google\s*drive|googledrive|google\s*드라이브|my\s*drive|내\s*드라이브|shared\s*drives?|공유\s*드라이브|gdrive|onedrive|dropbox|icloud(?:\s*drive)?)(?:[\\/]|$)/i;

// Revised Romanization of Korean tables (Unicode Hangul syllables U+AC00..U+D7A3)
const HANGUL_INITIALS = [
  'g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp',
  's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h',
];
const HANGUL_MEDIALS = [
  'a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o',
  'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i',
];
const HANGUL_FINALS = [
  '', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'l', 'm', 'l', 'l', 'l',
  'l', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't',
];

export function romanizeKorean(input) {
  let out = '';
  for (const ch of String(input || '')) {
    const code = ch.codePointAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const idx = code - 0xac00;
      const initial = Math.floor(idx / (21 * 28));
      const medial = Math.floor((idx % (21 * 28)) / 28);
      const finalIdx = idx % 28;
      out += HANGUL_INITIALS[initial] + HANGUL_MEDIALS[medial] + HANGUL_FINALS[finalIdx];
    } else if (/[a-zA-Z0-9]/.test(ch)) {
      out += ch.toLowerCase();
    } else if (/[\s\-_]/.test(ch)) {
      out += '_';
    }
  }
  return out.replace(/_+/g, '_').replace(/^_|_$/g, '');
}

export function deriveBookId(numStr, rawName, usedIds = new Set()) {
  let base = romanizeKorean(rawName);
  if (!base || RESERVED_IDS.has(base)) {
    base = `book_${String(numStr || '00').replace(/\D/g, '') || '00'}`;
  }
  if (!/^[a-z0-9]/.test(base)) {
    base = `book_${base}`;
  }
  base = base.slice(0, 56);

  let candidate = base;
  if (usedIds.has(candidate) || RESERVED_IDS.has(candidate)) {
    const suffix = String(numStr || '2').replace(/\D/g, '') || '2';
    candidate = `${base}_${suffix}`;
    let counter = 2;
    while (usedIds.has(candidate) || RESERVED_IDS.has(candidate)) {
      candidate = `${base}_${suffix}_${counter++}`;
    }
  }
  return candidate;
}

export function parseEnvContent(raw) {
  const parsed = {};
  for (const line of String(raw || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const cleaned = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eq = cleaned.indexOf('=');
    if (eq <= 0) continue;
    const key = cleaned.slice(0, eq).trim();
    if (!key) continue;
    let val = cleaned.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    parsed[key] = val;
  }
  return parsed;
}

export function getHomeDir() {
  return process.env.USERPROFILE || os.homedir();
}

function expandHomePath(p) {
  const s = String(p || '').trim();
  if (!s) return '';
  if (s === '~') return getHomeDir();
  if (s.startsWith('~/') || s.startsWith('~\\')) {
    return path.join(getHomeDir(), s.slice(2));
  }
  return s;
}

async function readFileIfExists(filePath) {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function lstatSafe(p) {
  try {
    return await fs.lstat(p);
  } catch {
    return null;
  }
}

/**
 * Loads environment variables from:
 *   1. Runtime env (`options.env || process.env`) — highest precedence
 *   2. Explicit `options.envFile` or `runtimeEnv.BOOKTOVIDEO_ENV_FILE`
 *   3. `~/.booktovideo.env` (unless `options.ignoreHomeEnv` is true)
 *   4. `<rootDir>/.env` — lowest precedence
 */
export async function loadBookToVideoEnv(rootDir = ROOT, options = {}) {
  const runtimeEnv = options.env || process.env;
  const merged = {};

  const candidates = [];
  if (options.envFile) {
    candidates.push(options.envFile);
  } else if (runtimeEnv.BOOKTOVIDEO_ENV_FILE) {
    candidates.push(expandHomePath(runtimeEnv.BOOKTOVIDEO_ENV_FILE));
  }
  if (!options.ignoreHomeEnv && !options.envFile && !runtimeEnv.BOOKTOVIDEO_ENV_FILE) {
    candidates.push(path.join(getHomeDir(), '.booktovideo.env'));
  }
  candidates.push(path.join(rootDir, '.env'));

  // Apply lowest precedence first so higher-precedence files override
  for (const candidate of candidates.reverse()) {
    const raw = await readFileIfExists(candidate);
    if (raw !== null) {
      Object.assign(merged, parseEnvContent(raw));
    }
  }

  // Runtime environment always wins when non-empty
  for (const [k, v] of Object.entries(runtimeEnv)) {
    if (v !== undefined && v !== '') {
      merged[k] = v;
    }
  }

  return merged;
}

function resolveOptionalDir(rawVal, rootDir, defaultDir) {
  const expanded = expandHomePath(rawVal);
  if (!expanded) return { dir: defaultDir, fromEnv: false };
  const resolved = path.isAbsolute(expanded)
    ? path.normalize(expanded)
    : path.resolve(rootDir, expanded);
  return { dir: resolved, fromEnv: true };
}

async function detectLinkTarget(dirPath) {
  const lst = await lstatSafe(dirPath);
  if (!lst) return { isLink: false, realPath: null };
  if (lst.isSymbolicLink()) {
    try {
      const rp = await fs.realpath(dirPath);
      return { isLink: true, realPath: rp };
    } catch {
      return { isLink: true, realPath: null };
    }
  }
  // On Windows, NTFS directory junctions may report as realpath != path
  try {
    const rp = await fs.realpath(dirPath);
    const normOrig = path.resolve(dirPath);
    if (rp && path.resolve(rp) !== normOrig) {
      return { isLink: true, realPath: rp };
    }
  } catch {}
  return { isLink: false, realPath: null };
}

export async function resolveStoragePaths(rootDir = ROOT, options = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const env = await loadBookToVideoEnv(resolvedRoot, options);

  const defaultRawDir = path.join(resolvedRoot, '01_raw_photos');
  const defaultFinalDir = path.join(resolvedRoot, '08_final_video');

  const rawResolved = resolveOptionalDir(env.BOOKTOVIDEO_RAW_DIR, resolvedRoot, defaultRawDir);
  const finalResolved = resolveOptionalDir(env.BOOKTOVIDEO_FINAL_DIR, resolvedRoot, defaultFinalDir);

  let rawDirSource = rawResolved.fromEnv ? 'env' : 'default';
  let finalDirSource = finalResolved.fromEnv ? 'env' : 'default';

  if (!rawResolved.fromEnv) {
    const linkInfo = await detectLinkTarget(defaultRawDir);
    if (linkInfo.isLink) rawDirSource = 'junction';
  }
  if (!finalResolved.fromEnv) {
    const linkInfo = await detectLinkTarget(defaultFinalDir);
    if (linkInfo.isLink) finalDirSource = 'junction';
  }

  return {
    rootDir: resolvedRoot,
    rawDir: rawResolved.dir,
    finalDir: finalResolved.dir,
    rawDirSource,
    finalDirSource,
    defaultRawDir,
    defaultFinalDir,
  };
}

export function isPathInsideCloudDrive(targetPath) {
  return CLOUD_DRIVE_PATH_RE.test(String(targetPath || ''));
}

export async function getDriveSeparationInfo(rootDir = ROOT, options = {}) {
  const storage = await resolveStoragePaths(rootDir, options);
  const resolvedRoot = storage.rootDir;

  const [hasGit, hasDriveDownTmp, hasDriveUpTmp] = await Promise.all([
    pathExists(path.join(resolvedRoot, '.git')),
    pathExists(path.join(resolvedRoot, '.tmp.drivedownload')),
    pathExists(path.join(resolvedRoot, '.tmp.driveupload')),
  ]);

  const inCloudPath = isPathInsideCloudDrive(resolvedRoot);
  const hasDriveArtifacts = hasDriveDownTmp || hasDriveUpTmp;
  const gitInsideDriveWarning = Boolean(hasGit && (inCloudPath || hasDriveArtifacts));

  const rawExternal =
    storage.rawDirSource === 'junction' ||
    (storage.rawDirSource === 'env' && path.resolve(storage.rawDir) !== path.resolve(storage.defaultRawDir));
  const finalExternal =
    storage.finalDirSource === 'junction' ||
    (storage.finalDirSource === 'env' && path.resolve(storage.finalDir) !== path.resolve(storage.defaultFinalDir));

  const driveSeparated = !gitInsideDriveWarning && (rawExternal || finalExternal);

  let warningMessage = null;
  if (gitInsideDriveWarning) {
    warningMessage =
      '현재 Git 저장소(.git/)가 Google Drive 동기화 폴더 내부에 있습니다. 저장소 손상 및 저사양 PC 성능 저하를 막기 위해 DRIVE_SYNC_SETUP.md 절차에 따라 코드 폴더를 로컬로 분리해 주세요.';
  }

  return {
    driveSeparated,
    rawDir: storage.rawDir,
    finalDir: storage.finalDir,
    rawDirSource: storage.rawDirSource,
    finalDirSource: storage.finalDirSource,
    gitInsideDriveWarning,
    warningMessage,
  };
}

function toPosixRel(rootDir, filePath) {
  if (!filePath) return '';
  if (!path.isAbsolute(filePath)) {
    return String(filePath).replace(/\\/g, '/').replace(/^\.\//, '');
  }
  const rel = path.relative(rootDir, filePath);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel.replace(/\\/g, '/');
  }
  return filePath;
}

function resolveRepoPath(rootDir, relOrAbs) {
  if (!relOrAbs) return '';
  const expanded = expandHomePath(relOrAbs);
  if (path.isAbsolute(expanded)) return path.normalize(expanded);
  return path.resolve(rootDir, expanded);
}

function resolveFinalOutputPath(rootDir, finalDir, relOrAbs, fallbackFilename) {
  if (!relOrAbs) {
    return path.join(finalDir, fallbackFilename);
  }
  const expanded = expandHomePath(relOrAbs);
  if (path.isAbsolute(expanded)) return path.normalize(expanded);

  const norm = expanded.replace(/\\/g, '/').replace(/^\.\//, '');
  if (norm.startsWith('08_final_video/')) {
    return path.join(finalDir, norm.slice('08_final_video/'.length));
  }
  if (!norm.includes('/')) {
    return path.join(finalDir, norm);
  }
  return path.resolve(rootDir, expanded);
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) {
    return tags.map((t) => String(t).trim()).filter(Boolean);
  }
  if (typeof tags === 'string') {
    return tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
  }
  return [];
}

function stripBrackets(title) {
  return String(title || '').replace(/[「」『』\[\]]/g, '').trim();
}

function extractNumberFromOcrPath(ocrPath) {
  const norm = String(ocrPath || '').replace(/\\/g, '/');
  const segments = norm.split('/').filter(Boolean);
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i];
    if (/^02_ocr_text$/i.test(seg) || /\.txt$/i.test(seg)) continue;
    const m = seg.match(NUMBERED_OCR_DIR_RE);
    if (m) return m[1];
  }
  return '';
}

function resolveBookEntry(raw, { rootDir, finalDir, source }) {
  const id = String(raw.id).trim();
  const ocrFile = resolveRepoPath(rootDir, raw.ocrFile || `02_ocr_text/${id}/full_book.txt`);
  const ocrDir = path.dirname(ocrFile);
  const ocrFolder = path.basename(ocrDir);
  const ocrPagesDir = raw.ocrPagesDir
    ? resolveRepoPath(rootDir, raw.ocrPagesDir)
    : path.join(ocrDir, 'pages');

  const scriptFile = resolveRepoPath(rootDir, raw.scriptFile || `03_scripts/${id}_full_script.md`);
  const imagesDir = resolveRepoPath(rootDir, raw.imagesDir || `05_export_for_edit/${id}_pilot`);
  const audioPath = resolveRepoPath(rootDir, raw.audioPath || `06_voice_and_bgm/${id}_gemini_tts.wav`);
  const tracksDir = resolveRepoPath(rootDir, raw.tracksDir || `06_voice_and_bgm/${id}_tracks`);
  const srtPath = resolveRepoPath(rootDir, raw.srtPath || `07_subtitles/subtitles_${id}_pilot.srt`);
  const outPath = resolveFinalOutputPath(rootDir, finalDir, raw.outPath, `${id}_pilot.mp4`);
  const reportPath = resolveFinalOutputPath(
    rootDir,
    finalDir,
    raw.reportPath,
    `${id}_pipeline_report.json`
  );

  const tags = normalizeTags(raw.tags);
  const number = String(raw.number || extractNumberFromOcrPath(raw.ocrFile || ocrFolder) || '').trim();
  const shortTitle = String(raw.shortTitle || raw.title || id).trim();
  const title = String(raw.title || shortTitle).trim();

  return {
    id,
    number,
    shortTitle,
    author: String(raw.author || '미상').trim(),
    title,
    description: String(raw.description || '').trim(),
    tags,
    tagsCsv: tags.join(','),
    artStyle: String(raw.artStyle || '따뜻한 수채화 동화책풍').trim(),
    copyrightType: String(raw.copyrightType || 'review_required').trim(),
    ttsTarget: String(raw.ttsTarget || id).trim(),
    ocrFolder,
    ocrFile,
    ocrPagesDir,
    scriptFile,
    imagesDir,
    audioPath,
    tracksDir,
    srtPath,
    outPath,
    reportPath,
    source,
    pathsRelative: {
      ocrFile: toPosixRel(rootDir, ocrFile),
      ocrPagesDir: toPosixRel(rootDir, ocrPagesDir),
      scriptFile: toPosixRel(rootDir, scriptFile),
      imagesDir: toPosixRel(rootDir, imagesDir),
      audioPath: toPosixRel(rootDir, audioPath),
      tracksDir: toPosixRel(rootDir, tracksDir),
      srtPath: toPosixRel(rootDir, srtPath),
      outPath: toPosixRel(rootDir, outPath),
      reportPath: toPosixRel(rootDir, reportPath),
    },
  };
}

async function readBooksConfig(rootDir) {
  const configPath = path.join(rootDir, 'books.json');
  let raw;
  try {
    raw = await fs.readFile(configPath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') {
      return { configPath, version: 1, books: [] };
    }
    throw err;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`books.json 파싱 오류 (${configPath}): ${err.message}`);
  }

  if (Array.isArray(parsed)) {
    return { configPath, version: 1, books: parsed };
  }
  if (parsed && Array.isArray(parsed.books)) {
    return { configPath, version: Number(parsed.version || 1), books: parsed.books };
  }
  if (parsed && typeof parsed === 'object') {
    const entries = Object.entries(parsed)
      .filter(([, v]) => v && typeof v === 'object' && !Array.isArray(v))
      .map(([k, v]) => ({ id: v.id || k, ...v }));
    return { configPath, version: 1, books: entries };
  }
  return { configPath, version: 1, books: [] };
}

function normalizePathKey(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

async function pickBestExistingScript(rootDir, id, rawName) {
  const candidates = [
    path.join(rootDir, '03_scripts', `${id}_full_script.md`),
    path.join(rootDir, '03_scripts', `${id}_pilot_script.md`),
    path.join(rootDir, '03_scripts', `${rawName}_full_script.md`),
    path.join(rootDir, '03_scripts', `${rawName}_pilot_script.md`),
  ];
  for (const c of candidates) {
    if (await pathExists(c)) return c;
  }
  return candidates[0];
}

/**
 * Auto-discovers any `02_ocr_text/NN_<name>/` directory not yet listed in `books.json`.
 */
export async function discoverOcrBooks(rootDir = ROOT, options = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const storage = await resolveStoragePaths(resolvedRoot, options);
  const config = options._config || (await readBooksConfig(resolvedRoot));

  const configuredOcrDirs = new Set();
  const configuredFolderNames = new Set();
  const usedIds = new Set();

  for (const entry of config.books) {
    if (entry.id) usedIds.add(String(entry.id).trim().toLowerCase());
    if (entry.ocrFile) {
      const absOcr = resolveRepoPath(resolvedRoot, entry.ocrFile);
      configuredOcrDirs.add(normalizePathKey(path.dirname(absOcr)));
      configuredFolderNames.add(path.basename(path.dirname(absOcr)));
    }
  }

  const ocrRoot = path.join(resolvedRoot, '02_ocr_text');
  let dirEntries;
  try {
    dirEntries = await fs.readdir(ocrRoot, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }

  const numberedDirs = dirEntries
    .filter((d) => d.isDirectory() && !d.name.startsWith('.') && NUMBERED_OCR_DIR_RE.test(d.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  const discovered = [];
  for (const dirent of numberedDirs) {
    const fullDir = path.join(ocrRoot, dirent.name);
    if (configuredOcrDirs.has(normalizePathKey(fullDir)) || configuredFolderNames.has(dirent.name)) {
      continue;
    }

    const match = dirent.name.match(NUMBERED_OCR_DIR_RE);
    const numStr = match[1];
    const rawName = match[2].trim();
    const cleanName = rawName.replace(/_/g, ' ').trim() || dirent.name;
    const id = deriveBookId(numStr, rawName, usedIds);
    usedIds.add(id);

    const scriptFile = await pickBestExistingScript(resolvedRoot, id, rawName);
    const tagPrimary = cleanName.replace(/\s+/g, '');

    const rawEntry = {
      id,
      number: numStr,
      shortTitle: `「${cleanName}」`,
      author: '미상',
      title: `「${cleanName}」 스토리텔링 요약·해설`,
      description:
        `원작: 「${cleanName}」\n` +
        `BookToVideo 자동화 파이프라인으로 제작된 스토리텔링 콘텐츠입니다.\n\n` +
        `#${tagPrimary} #한국문학 #스토리텔링 #오디오북`,
      tags: [cleanName, '한국문학', '스토리텔링', '오디오북'],
      ocrFile: path.join('02_ocr_text', dirent.name, 'full_book.txt'),
      ocrPagesDir: path.join('02_ocr_text', dirent.name, 'pages'),
      scriptFile: toPosixRel(resolvedRoot, scriptFile),
      imagesDir: path.join('05_export_for_edit', `${id}_pilot`),
      audioPath: path.join('06_voice_and_bgm', `${id}_gemini_tts.wav`),
      tracksDir: path.join('06_voice_and_bgm', `${id}_tracks`),
      ttsTarget: id,
      srtPath: path.join('07_subtitles', `subtitles_${id}_pilot.srt`),
      outPath: path.join('08_final_video', `${id}_pilot.mp4`),
      reportPath: path.join('08_final_video', `${id}_pipeline_report.json`),
      artStyle: '따뜻한 수채화 동화책풍',
      copyrightType: 'review_required',
    };

    discovered.push(
      resolveBookEntry(rawEntry, {
        rootDir: resolvedRoot,
        finalDir: storage.finalDir,
        source: 'discovered',
      })
    );
  }

  return discovered;
}

/**
 * Loads all configured books from `books.json` plus any auto-discovered OCR books.
 */
export async function loadBooks(rootDir = ROOT, options = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const storage = await resolveStoragePaths(resolvedRoot, options);
  const config = await readBooksConfig(resolvedRoot);

  const configured = config.books.map((entry) =>
    resolveBookEntry(entry, {
      rootDir: resolvedRoot,
      finalDir: storage.finalDir,
      source: 'config',
    })
  );

  const discovered = await discoverOcrBooks(resolvedRoot, {
    ...options,
    _config: config,
  });

  return [...configured, ...discovered];
}

/**
 * Resolves a single book by ID, OCR folder name (e.g. `03_심청전`),
 * number prefix (e.g. `03` or `3`), or short title (e.g. `심청전`).
 */
export async function getBook(bookId, rootDir = ROOT, options = {}) {
  const query = String(bookId || '').trim();
  if (!query) return null;

  const books = await loadBooks(rootDir, options);
  const qLower = query.toLowerCase();
  const qStrip = stripBrackets(query).toLowerCase();
  const qNumeric = /^\d+$/.test(query) ? String(Number(query)) : null;

  // 1. Exact ID match
  const byId = books.find((b) => b.id.toLowerCase() === qLower);
  if (byId) return byId;

  // 2. OCR folder name match (e.g. 03_심청전)
  const byFolder = books.find((b) => b.ocrFolder && b.ocrFolder.toLowerCase() === qLower);
  if (byFolder) return byFolder;

  // 3. Number prefix match (e.g. 03 or 3)
  if (qNumeric !== null) {
    const byNum = books.find((b) => {
      if (!b.number) return false;
      return b.number === query || String(Number(b.number)) === qNumeric;
    });
    if (byNum) return byNum;
  }

  // 4. Short title or folder suffix match (e.g. 심청전 or 「심청전」)
  const byTitle = books.find((b) => {
    const shortClean = stripBrackets(b.shortTitle).toLowerCase();
    const folderMatch = b.ocrFolder?.match(NUMBERED_OCR_DIR_RE);
    const folderName = folderMatch ? folderMatch[2].trim().toLowerCase() : '';
    return shortClean === qStrip || folderName === qStrip;
  });
  if (byTitle) return byTitle;

  return null;
}

function makeRegistryError(message, code, statusCode = 400) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = statusCode;
  return err;
}

function nextBookNumber(existingBooks) {
  let maxNum = 0;
  for (const b of existingBooks) {
    const n = Number(b.number || extractNumberFromOcrPath(b.ocrFile));
    if (Number.isFinite(n) && n > maxNum) maxNum = n;
  }
  return String(maxNum + 1).padStart(2, '0');
}

/**
 * Validates and persists a new book entry into `<rootDir>/books.json`.
 */
export async function addBook(entry, rootDir = ROOT, options = {}) {
  if (!entry || typeof entry !== 'object') {
    throw makeRegistryError('등록할 작품 정보가 올바른 객체 형식이 아닙니다.', 'VALIDATION_ERROR', 400);
  }

  const resolvedRoot = path.resolve(rootDir);
  const id = String(entry.id || '').trim().toLowerCase();
  if (!id || !VALID_ID_RE.test(id) || RESERVED_IDS.has(id)) {
    throw makeRegistryError(
      `유효하지 않은 작품 ID입니다: "${entry.id || ''}" (영문 소문자·숫자·밑줄·하이픈만 사용 가능, 'all' 등 예약어 제외)`,
      'VALIDATION_ERROR',
      400
    );
  }

  const title = String(entry.title || '').trim();
  if (!title) {
    throw makeRegistryError('작품 제목(title)은 필수 입력 항목입니다.', 'VALIDATION_ERROR', 400);
  }

  const rawOcr = String(entry.ocrFile || entry.ocr || '').trim();
  if (!rawOcr) {
    throw makeRegistryError('OCR 파일 경로(ocrFile 또는 ocr)는 필수 입력 항목입니다.', 'VALIDATION_ERROR', 400);
  }

  let normalizedOcr = toPosixRel(resolvedRoot, rawOcr).replace(/\/+$/, '');
  if (!/\.txt$/i.test(normalizedOcr)) {
    normalizedOcr = `${normalizedOcr}/full_book.txt`;
  }

  const config = await readBooksConfig(resolvedRoot);
  const existingIdx = config.books.findIndex((b) => String(b.id || '').toLowerCase() === id);
  if (existingIdx !== -1 && !options.overwrite) {
    throw makeRegistryError(`이미 books.json에 등록된 작품 ID입니다: ${id}`, 'DUPLICATE_BOOK', 409);
  }

  const ocrDirRel = normalizedOcr.includes('/')
    ? normalizedOcr.slice(0, normalizedOcr.lastIndexOf('/'))
    : '02_ocr_text';
  const number =
    String(entry.number || '').trim() ||
    extractNumberFromOcrPath(normalizedOcr) ||
    nextBookNumber(config.books);

  const shortTitle = String(entry.shortTitle || `「${stripBrackets(title)}」`).trim();
  const cleanTagBase = stripBrackets(shortTitle).replace(/\s+/g, '') || id;
  const tags = normalizeTags(entry.tags);
  const finalTags = tags.length > 0 ? tags : [cleanTagBase, '한국문학', '스토리텔링', '오디오북'];

  const description =
    String(entry.description || '').trim() ||
    `원작: ${shortTitle}\nBookToVideo 자동화 파이프라인으로 제작된 스토리텔링 콘텐츠입니다.\n\n#${cleanTagBase} #한국문학 #스토리텔링 #오디오북`;

  const stored = {
    id,
    number,
    shortTitle,
    author: String(entry.author || '미상').trim(),
    title,
    description,
    tags: finalTags,
    ocrFile: normalizedOcr,
    ocrPagesDir: entry.ocrPagesDir
      ? toPosixRel(resolvedRoot, entry.ocrPagesDir)
      : `${ocrDirRel}/pages`,
    scriptFile: entry.scriptFile || entry.script
      ? toPosixRel(resolvedRoot, entry.scriptFile || entry.script)
      : `03_scripts/${id}_full_script.md`,
    imagesDir: entry.imagesDir || entry.images
      ? toPosixRel(resolvedRoot, entry.imagesDir || entry.images)
      : `05_export_for_edit/${id}_pilot`,
    audioPath: entry.audioPath || entry.audio
      ? toPosixRel(resolvedRoot, entry.audioPath || entry.audio)
      : `06_voice_and_bgm/${id}_gemini_tts.wav`,
    tracksDir: entry.tracksDir || entry.tracks
      ? toPosixRel(resolvedRoot, entry.tracksDir || entry.tracks)
      : `06_voice_and_bgm/${id}_tracks`,
    ttsTarget: String(entry.ttsTarget || id).trim(),
    srtPath: entry.srtPath || entry.srt
      ? toPosixRel(resolvedRoot, entry.srtPath || entry.srt)
      : `07_subtitles/subtitles_${id}_pilot.srt`,
    outPath: entry.outPath || entry.out
      ? toPosixRel(resolvedRoot, entry.outPath || entry.out)
      : `08_final_video/${id}_pilot.mp4`,
    reportPath: entry.reportPath
      ? toPosixRel(resolvedRoot, entry.reportPath)
      : `08_final_video/${id}_pipeline_report.json`,
    artStyle: String(entry.artStyle || entry.style || '따뜻한 수채화 동화책풍').trim(),
    copyrightType: String(entry.copyrightType || entry.copyright || 'review_required').trim(),
  };

  const nextBooks = [...config.books];
  if (existingIdx !== -1) {
    nextBooks[existingIdx] = stored;
  } else {
    nextBooks.push(stored);
  }

  const outJson = {
    version: config.version || 1,
    books: nextBooks,
  };

  await fs.mkdir(resolvedRoot, { recursive: true });
  await fs.writeFile(config.configPath, JSON.stringify(outJson, null, 2) + '\n', 'utf8');

  const storage = await resolveStoragePaths(resolvedRoot, options);
  return resolveBookEntry(stored, {
    rootDir: resolvedRoot,
    finalDir: storage.finalDir,
    source: 'config',
  });
}

function parseCliFlags(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      opts[key] = true;
    } else {
      opts[key] = next;
      i++;
    }
  }
  return opts;
}

function printCliUsage() {
  console.log(`사용법:
  node scripts/book_registry.mjs list [--json] [--root <dir>]
  node scripts/book_registry.mjs discover [--json] [--root <dir>]
  node scripts/book_registry.mjs add --id <id> --title <title> --ocr <relpath> [--style <style>] [--author <author>] [--tags <a,b,c>] [--copyright <type>] [--root <dir>]`);
}

async function runCli(argv = process.argv.slice(2)) {
  const cmd = argv[0];
  const flags = parseCliFlags(argv.slice(1));
  const rootDir = flags.root ? path.resolve(flags.root) : ROOT;

  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    printCliUsage();
    return;
  }

  if (cmd === 'list') {
    const books = await loadBooks(rootDir);
    const drive = await getDriveSeparationInfo(rootDir);
    if (flags.json) {
      console.log(JSON.stringify({ books, environment: drive }, null, 2));
      return;
    }
    console.log(`[BookToVideo 작품 레지스트리] 총 ${books.length}개 작품`);
    console.log(`  원본 폴더(RAW):   ${drive.rawDir} (${drive.rawDirSource})`);
    console.log(`  최종 폴더(FINAL): ${drive.finalDir} (${drive.finalDirSource})`);
    if (drive.gitInsideDriveWarning) {
      console.log(`  [경고] ${drive.warningMessage}`);
    }
    console.log('');
    for (const b of books) {
      const badge = b.source === 'config' ? '[설정됨]  ' : '[자동발견]';
      const [ocrOk, scriptOk] = await Promise.all([pathExists(b.ocrFile), pathExists(b.scriptFile)]);
      console.log(
        `  ${badge} ${b.number ? `${b.number} ` : ''}${b.id.padEnd(16)} | ${b.shortTitle} | OCR=${ocrOk ? 'OK' : '없음'} | 대본=${scriptOk ? 'OK' : '없음'} | 화풍=${b.artStyle}`
      );
    }
    return;
  }

  if (cmd === 'discover') {
    const discovered = await discoverOcrBooks(rootDir);
    if (flags.json) {
      console.log(JSON.stringify({ discovered }, null, 2));
      return;
    }
    if (discovered.length === 0) {
      console.log('[자동발견] books.json에 미등록된 신규 02_ocr_text/NN_<작품명>/ 폴더가 없습니다.');
      return;
    }
    console.log(`[자동발견] 신규 작품 ${discovered.length}건 발견:`);
    for (const b of discovered) {
      console.log(`  - ${b.ocrFolder} -> id="${b.id}", 제목="${b.title}", OCR="${b.pathsRelative.ocrFile}"`);
    }
    return;
  }

  if (cmd === 'add') {
    const created = await addBook(
      {
        id: flags.id,
        title: flags.title,
        shortTitle: flags['short-title'],
        author: flags.author,
        description: flags.description,
        tags: flags.tags,
        ocrFile: flags.ocr || flags['ocr-file'],
        scriptFile: flags.script,
        imagesDir: flags.images,
        audioPath: flags.audio,
        tracksDir: flags.tracks,
        ttsTarget: flags['tts-target'],
        srtPath: flags.srt,
        outPath: flags.out,
        artStyle: flags.style || flags['art-style'],
        copyrightType: flags.copyright,
      },
      rootDir,
      { overwrite: Boolean(flags.overwrite) }
    );
    if (flags.json) {
      console.log(JSON.stringify(created, null, 2));
    } else {
      console.log(`[등록 완료] books.json에 작품이 추가되었습니다:`);
      console.log(`  ID:    ${created.id}`);
      console.log(`  제목:  ${created.title}`);
      console.log(`  OCR:   ${created.pathsRelative.ocrFile}`);
      console.log(`  대본:  ${created.pathsRelative.scriptFile}`);
      console.log(`  화풍:  ${created.artStyle}`);
      console.log(`  출력:  ${created.outPath}`);
    }
    return;
  }

  console.error(`알 수 없는 명령입니다: ${cmd}`);
  printCliUsage();
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch((err) => {
    console.error('[book_registry] 오류:', err.message);
    process.exit(1);
  });
}
