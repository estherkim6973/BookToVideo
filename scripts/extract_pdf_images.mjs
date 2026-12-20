import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DEFAULT_DPI = 200;

const POPPLER_INSTALL_GUIDE = [
  'PDF에서 이미지와 텍스트를 모두 추출하지 못했습니다 (이미지 0장, 텍스트 0자).',
  '스마트폰 스캔 PDF가 FlateDecode/PNG 이미지 형식이거나 손상·암호화된 PDF일 수 있습니다.',
  '',
  '해결 방법 — PDF 렌더러(Poppler / pdftoppm) 설치 후 다시 실행하세요:',
  '  • Windows (winget): winget install oschwartz10612.Poppler',
  '  • Windows (choco):  choco install poppler',
  '  • Windows (수동):   Poppler for Windows 압축 해제 후 bin 폴더를 시스템 PATH에 추가',
  '  • Linux (Ubuntu/Debian): sudo apt-get install -y poppler-utils',
  '  • macOS (Homebrew): brew install poppler',
  '  • 대안 도구: MuPDF(mutool), Ghostscript(gs/gswin64c), 또는 Python(pymupdf / pdf2image)',
].join('\n');

async function loadEnvOptional() {
  const candidates = [
    path.join(process.env.USERPROFILE || os.homedir(), '.booktovideo.env'),
    path.join(ROOT, '.env'),
  ];
  for (const envPath of candidates) {
    try {
      const raw = await fs.readFile(envPath, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq === -1) continue;
        const key = trimmed.slice(0, eq).trim();
        const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        if (!(key in process.env)) process.env[key] = val;
      }
    } catch {
      // Optional env file
    }
  }
}

async function cleanPreviousOutputs(outDir) {
  try {
    const entries = await fs.readdir(outDir);
    await Promise.all(
      entries
        .filter((name) => /^page[-_]\d+\.(jpg|jpeg|png)$/i.test(name) || name === 'extracted_text.txt')
        .map((name) => fs.rm(path.join(outDir, name), { force: true }))
    );
  } catch {
    // Directory may not exist yet
  }
}

async function findExecutable(cmd, env = process.env) {
  const pathVal = env.PATH || env.Path || '';
  if (!pathVal) return null;

  const isWin = process.platform === 'win32';
  const sep = isWin ? ';' : ':';
  const dirs = pathVal.split(sep).filter(Boolean);
  const hasExt = path.extname(cmd) !== '';
  const exts = isWin
    ? hasExt
      ? ['']
      : (env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : [''];

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${cmd}${ext}`);
      try {
        await fs.access(candidate, isWin ? fsSync.constants.F_OK : fsSync.constants.X_OK);
        const st = await fs.stat(candidate);
        if (st.isFile()) return candidate;
      } catch {
        // Continue searching PATH
      }
    }
  }
  return null;
}

async function normalizeRenderedPages(outDir, ext) {
  const entries = await fs.readdir(outDir);
  const extLower = ext.toLowerCase();
  const matched = entries
    .filter((name) => {
      const lower = name.toLowerCase();
      return /^page[-_]\d+\.(jpg|jpeg|png)$/i.test(name) && lower.endsWith(`.${extLower}`);
    })
    .sort((a, b) => {
      const numA = parseInt(a.match(/(\d+)/)?.[1] || '0', 10);
      const numB = parseInt(b.match(/(\d+)/)?.[1] || '0', 10);
      return numA - numB || a.localeCompare(b);
    });

  if (matched.length === 0) return 0;

  // Rename through temporary names to avoid collisions on case-insensitive or overlapping names
  const tempNames = [];
  for (let i = 0; i < matched.length; i++) {
    const tmpName = `.__tmp_page_${String(i + 1).padStart(4, '0')}.${extLower}`;
    await fs.rename(path.join(outDir, matched[i]), path.join(outDir, tmpName));
    tempNames.push(tmpName);
  }
  for (let i = 0; i < tempNames.length; i++) {
    const finalName = `page_${String(i + 1).padStart(3, '0')}.${extLower}`;
    await fs.rename(path.join(outDir, tempNames[i]), path.join(outDir, finalName));
  }

  return matched.length;
}

/**
 * Strategy 1: Fast raw JPEG (FF D8 FF) stream extraction (zero dependencies).
 */
async function extractJpegsFromPdf(buf, outDir) {
  const latin = buf.toString('latin1');
  const streamRegex = /(?<![A-Za-z])stream(?:\r\n|\n)/g;
  let match;
  let count = 0;

  while ((match = streamRegex.exec(latin)) !== null) {
    const start = match.index + match[0].length;
    // Check JPEG SOI marker (FF D8 FF)
    if (
      start + 3 < buf.length &&
      buf[start] === 0xff &&
      buf[start + 1] === 0xd8 &&
      buf[start + 2] === 0xff
    ) {
      const endMarker = latin.indexOf('endstream', start);
      if (endMarker === -1) break;

      let end = endMarker;
      // Trim trailing CRLF / LF before endstream
      while (end > start && (buf[end - 1] === 0x0a || buf[end - 1] === 0x0d)) {
        end--;
      }

      if (end - start >= 4) {
        const jpg = buf.subarray(start, end);
        count++;
        const outName = `page_${String(count).padStart(3, '0')}.jpg`;
        await fs.writeFile(path.join(outDir, outName), jpg);
      }
      streamRegex.lastIndex = endMarker + 9;
    }
  }

  return count;
}

const PYTHON_RENDER_SCRIPT = `
import os, sys
pdf_path, out_dir, dpi = sys.argv[1], sys.argv[2], int(sys.argv[3])
try:
    import fitz
    doc = fitz.open(pdf_path)
    for i, page in enumerate(doc, 1):
        pix = page.get_pixmap(dpi=dpi)
        pix.save(os.path.join(out_dir, f"page_{i:03d}.png"))
    print(f"METHOD:python_fitz:{len(doc)}")
    sys.exit(0)
except ImportError:
    pass
try:
    from pdf2image import convert_from_path
    imgs = convert_from_path(pdf_path, dpi=dpi)
    for i, img in enumerate(imgs, 1):
        img.save(os.path.join(out_dir, f"page_{i:03d}.jpg"), "JPEG")
    print(f"METHOD:python_pdf2image:{len(imgs)}")
    sys.exit(0)
except ImportError:
    sys.exit(42)
`;

/**
 * Strategy 2: External PDF rasterizer fallback.
 * Detection order: pdftoppm -> mutool -> gs / gswin64c -> python3 (fitz / pdf2image).
 */
async function rasterizeWithExternalRenderer(pdfPath, outDir, { dpi = DEFAULT_DPI, env = process.env } = {}) {
  const execOpts = { env, maxBuffer: 20 * 1024 * 1024 };

  // 1. pdftoppm (-jpeg -r 200)
  const pdftoppmBin = await findExecutable('pdftoppm', env);
  if (pdftoppmBin) {
    try {
      await execFileAsync(pdftoppmBin, ['-jpeg', '-r', String(dpi), pdfPath, path.join(outDir, 'page')], execOpts);
      const count = await normalizeRenderedPages(outDir, 'jpg');
      if (count > 0) return { method: 'pdftoppm', imageCount: count };
    } catch {
      await cleanPreviousOutputs(outDir);
    }
  }

  // 2. mutool (draw -F png -r 200)
  const mutoolBin = await findExecutable('mutool', env);
  if (mutoolBin) {
    try {
      await execFileAsync(
        mutoolBin,
        ['draw', '-F', 'png', '-r', String(dpi), '-o', path.join(outDir, 'page_%03d.png'), pdfPath],
        execOpts
      );
      const count = await normalizeRenderedPages(outDir, 'png');
      if (count > 0) return { method: 'mutool', imageCount: count };
    } catch {
      await cleanPreviousOutputs(outDir);
    }
  }

  // 3. gs / gswin64c (-sDEVICE=jpeg -r200)
  for (const gsName of ['gs', 'gswin64c']) {
    const gsBin = await findExecutable(gsName, env);
    if (!gsBin) continue;
    try {
      await execFileAsync(
        gsBin,
        [
          '-dNOPAUSE',
          '-dBATCH',
          '-dSAFER',
          '-sDEVICE=jpeg',
          `-r${dpi}`,
          `-sOutputFile=${path.join(outDir, 'page_%03d.jpg')}`,
          pdfPath,
        ],
        execOpts
      );
      const count = await normalizeRenderedPages(outDir, 'jpg');
      if (count > 0) return { method: gsName, imageCount: count };
    } catch {
      await cleanPreviousOutputs(outDir);
    }
  }

  // 4. python3 / python with fitz (PyMuPDF) or pdf2image
  for (const pyName of ['python3', 'python']) {
    const pyBin = await findExecutable(pyName, env);
    if (!pyBin) continue;
    try {
      const { stdout } = await execFileAsync(
        pyBin,
        ['-c', PYTHON_RENDER_SCRIPT, pdfPath, outDir, String(dpi)],
        execOpts
      );
      const m = stdout.match(/METHOD:(python_(?:fitz|pdf2image)):(\d+)/);
      const method = m ? m[1] : 'python_render';
      const ext = method === 'python_fitz' ? 'png' : 'jpg';
      const count = await normalizeRenderedPages(outDir, ext);
      if (count > 0) return { method, imageCount: count };
    } catch {
      await cleanPreviousOutputs(outDir);
    }
  }

  return { method: null, imageCount: 0 };
}

function decodePdfBytes(bytes) {
  if (!bytes || bytes.length === 0) return '';
  // UTF-16BE BOM (FE FF)
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  const buf = Buffer.from(bytes);
  const utf8 = buf.toString('utf8');
  if (!utf8.includes('\uFFFD')) {
    return utf8;
  }
  return buf.toString('latin1');
}

function readPdfLiteralString(str, startIdx) {
  let i = startIdx + 1;
  let depth = 1;
  const bytes = [];
  while (i < str.length && depth > 0) {
    const ch = str[i];
    if (ch === '\\') {
      i++;
      if (i >= str.length) break;
      const esc = str[i];
      if (esc === 'n') {
        bytes.push(0x0a);
        i++;
      } else if (esc === 'r') {
        bytes.push(0x0d);
        i++;
      } else if (esc === 't') {
        bytes.push(0x09);
        i++;
      } else if (esc === 'b') {
        bytes.push(0x08);
        i++;
      } else if (esc === 'f') {
        bytes.push(0x0c);
        i++;
      } else if (esc === '(' || esc === ')' || esc === '\\') {
        bytes.push(esc.charCodeAt(0));
        i++;
      } else if (esc === '\r') {
        i++;
        if (str[i] === '\n') i++;
      } else if (esc === '\n') {
        i++;
      } else if (esc >= '0' && esc <= '7') {
        let oct = esc;
        i++;
        for (let k = 0; k < 2 && i < str.length && str[i] >= '0' && str[i] <= '7'; k++) {
          oct += str[i++];
        }
        bytes.push(parseInt(oct, 8) & 0xff);
      } else {
        bytes.push(esc.charCodeAt(0) & 0xff);
        i++;
      }
    } else if (ch === '(') {
      depth++;
      bytes.push(0x28);
      i++;
    } else if (ch === ')') {
      depth--;
      if (depth > 0) bytes.push(0x29);
      i++;
    } else {
      bytes.push(str.charCodeAt(i) & 0xff);
      i++;
    }
  }
  return { text: decodePdfBytes(bytes), nextIdx: i };
}

function readPdfHexString(str, startIdx) {
  let i = startIdx + 1;
  let hex = '';
  while (i < str.length && str[i] !== '>') {
    const ch = str[i];
    if (/[0-9a-fA-F]/.test(ch)) hex += ch;
    i++;
  }
  if (i < str.length && str[i] === '>') i++;
  if (hex.length % 2 === 1) hex += '0';
  const bytes = [];
  for (let j = 0; j < hex.length; j += 2) {
    bytes.push(parseInt(hex.slice(j, j + 2), 16));
  }
  return { text: decodePdfBytes(bytes), nextIdx: i };
}

function isPdfDelimiter(ch) {
  return (
    ch === ' ' ||
    ch === '\t' ||
    ch === '\r' ||
    ch === '\n' ||
    ch === '\f' ||
    ch === '\0' ||
    ch === '(' ||
    ch === ')' ||
    ch === '<' ||
    ch === '>' ||
    ch === '[' ||
    ch === ']' ||
    ch === '{' ||
    ch === '}' ||
    ch === '/' ||
    ch === '%'
  );
}

function extractTextFromContentStream(contentStr) {
  const lines = [];
  let currentLine = '';
  let inText = false;
  let stack = [];
  let i = 0;
  const len = contentStr.length;

  const flushLine = () => {
    const trimmed = currentLine.trim();
    if (trimmed) lines.push(trimmed);
    currentLine = '';
  };

  while (i < len) {
    const ch = contentStr[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\0') {
      i++;
      continue;
    }

    // Comment
    if (ch === '%') {
      while (i < len && contentStr[i] !== '\n' && contentStr[i] !== '\r') i++;
      continue;
    }

    // Literal string
    if (ch === '(') {
      const { text, nextIdx } = readPdfLiteralString(contentStr, i);
      if (inText) stack.push({ type: 'str', value: text });
      i = nextIdx;
      continue;
    }

    // Dictionary delimiters
    if (ch === '<' && contentStr[i + 1] === '<') {
      i += 2;
      continue;
    }
    if (ch === '>' && contentStr[i + 1] === '>') {
      i += 2;
      continue;
    }

    // Hex string
    if (ch === '<') {
      const { text, nextIdx } = readPdfHexString(contentStr, i);
      if (inText) stack.push({ type: 'str', value: text });
      i = nextIdx;
      continue;
    }

    // Array (used by TJ operator)
    if (ch === '[') {
      i++;
      const items = [];
      while (i < len && contentStr[i] !== ']') {
        const c = contentStr[i];
        if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '\f' || c === '\0') {
          i++;
        } else if (c === '(') {
          const { text, nextIdx } = readPdfLiteralString(contentStr, i);
          items.push({ type: 'str', value: text });
          i = nextIdx;
        } else if (c === '<' && contentStr[i + 1] !== '<') {
          const { text, nextIdx } = readPdfHexString(contentStr, i);
          items.push({ type: 'str', value: text });
          i = nextIdx;
        } else {
          const start = i;
          while (i < len && !isPdfDelimiter(contentStr[i])) i++;
          if (i === start) {
            i++;
          } else {
            const tok = contentStr.slice(start, i);
            const num = Number(tok);
            if (!Number.isNaN(num)) items.push({ type: 'num', value: num });
          }
        }
      }
      if (i < len && contentStr[i] === ']') i++;
      if (inText) stack.push({ type: 'arr', items });
      continue;
    }

    // Name token
    if (ch === '/') {
      const start = i;
      i++;
      while (i < len && !isPdfDelimiter(contentStr[i])) i++;
      if (inText) stack.push({ type: 'name', value: contentStr.slice(start, i) });
      continue;
    }

    // Other single-char delimiters
    if (ch === ']' || ch === '>' || ch === ')' || ch === '{' || ch === '}') {
      i++;
      continue;
    }

    // Number or operator word
    const start = i;
    while (i < len && !isPdfDelimiter(contentStr[i])) i++;
    const word = contentStr.slice(start, i);

    if (word === 'BT') {
      inText = true;
      stack = [];
    } else if (word === 'ET') {
      flushLine();
      inText = false;
      stack = [];
    } else if (inText) {
      if (word === 'Tj' || word === "'" || word === '"') {
        if ((word === "'" || word === '"') && currentLine) {
          flushLine();
        }
        for (let s = stack.length - 1; s >= 0; s--) {
          if (stack[s].type === 'str') {
            currentLine += stack[s].value;
            break;
          }
        }
        stack = [];
      } else if (word === 'TJ') {
        for (let s = stack.length - 1; s >= 0; s--) {
          if (stack[s].type === 'arr') {
            for (const item of stack[s].items) {
              if (item.type === 'str') {
                currentLine += item.value;
              } else if (item.type === 'num' && item.value <= -120 && currentLine && !currentLine.endsWith(' ')) {
                currentLine += ' ';
              }
            }
            break;
          }
        }
        stack = [];
      } else if (word === 'T*') {
        flushLine();
        stack = [];
      } else if (word === 'Td' || word === 'TD') {
        const nums = stack.filter((x) => x.type === 'num');
        const ty = nums.length >= 2 ? nums[nums.length - 1].value : 0;
        if (ty !== 0 && currentLine) {
          flushLine();
        }
        stack = [];
      } else if (word === 'Tm') {
        if (currentLine) flushLine();
        stack = [];
      } else if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
        stack.push({ type: 'num', value: Number(word) });
      } else {
        stack = [];
      }
    }
  }

  flushLine();
  return lines.join('\n').trim();
}

function inflatePdfStream(rawBuf) {
  const attempts = [rawBuf];
  // Also try trimming trailing CR/LF before endstream
  let end = rawBuf.length;
  while (end > 0 && (rawBuf[end - 1] === 0x0a || rawBuf[end - 1] === 0x0d)) {
    end--;
  }
  if (end < rawBuf.length) {
    attempts.push(rawBuf.subarray(0, end));
  }

  for (const candidate of attempts) {
    try {
      return zlib.inflateSync(candidate);
    } catch {
      // Try raw inflate next
    }
    try {
      return zlib.inflateRawSync(candidate);
    } catch {
      // Continue
    }
  }
  return null;
}

function isMeaningfulText(text) {
  if (!text) return false;
  const cleaned = text.trim();
  if (!cleaned) return false;
  return /[A-Za-z0-9\uAC00-\uD7A3\u3131-\u318E\u4E00-\u9FFF]/.test(cleaned);
}

/**
 * Strategy 3: Embedded text extraction via pdftotext or pure-JS FlateDecode/PDF stream parser.
 */
async function extractEmbeddedText(pdfPath, buf, { skipExternalRenderers = false, env = process.env } = {}) {
  // 3a. Try pdftotext if available
  if (!skipExternalRenderers) {
    const pdftotextBin = await findExecutable('pdftotext', env);
    if (pdftotextBin) {
      try {
        const { stdout } = await execFileAsync(pdftotextBin, ['-enc', 'UTF-8', pdfPath, '-'], {
          env,
          maxBuffer: 20 * 1024 * 1024,
        });
        if (isMeaningfulText(stdout)) {
          return { method: 'pdftotext', text: stdout.trim() };
        }
      } catch {
        // Fall through to pure-JS FlateDecode parser
      }
    }
  }

  // 3b. Pure-JS FlateDecode / content stream parser
  const latin = buf.toString('latin1');
  const streamRegex = /(?<![A-Za-z])stream(?:\r\n|\n)/g;
  const extractedBlocks = [];
  let usedFlate = false;
  let match;

  while ((match = streamRegex.exec(latin)) !== null) {
    const streamStart = match.index + match[0].length;
    const endMarker = latin.indexOf('endstream', streamStart);
    if (endMarker === -1) break;

    // Inspect preceding object dictionary (up to 4096 bytes back)
    const lookbackStart = Math.max(0, match.index - 4096);
    let headerChunk = latin.slice(lookbackStart, match.index);
    const lastBoundary = Math.max(headerChunk.lastIndexOf('endobj'), headerChunk.lastIndexOf('endstream'));
    if (lastBoundary !== -1) {
      headerChunk = headerChunk.slice(lastBoundary);
    }

    // Skip non-content streams (images, fonts, metadata, xref/object streams)
    if (
      /\/Subtype\s*\/Image\b/.test(headerChunk) ||
      /\/Type\s*\/(?:Metadata|XRef|ObjStm)\b/.test(headerChunk) ||
      /\/Length1\b/.test(headerChunk)
    ) {
      streamRegex.lastIndex = endMarker + 9;
      continue;
    }

    const rawSlice = buf.subarray(streamStart, endMarker);
    const hasFilter = /\/Filter\b/.test(headerChunk);
    const isFlate = /\/FlateDecode\b/.test(headerChunk);

    let decodedBuf = null;
    if (hasFilter) {
      if (!isFlate) {
        streamRegex.lastIndex = endMarker + 9;
        continue;
      }
      decodedBuf = inflatePdfStream(rawSlice);
      if (decodedBuf) usedFlate = true;
    } else {
      decodedBuf = rawSlice;
    }

    if (decodedBuf && decodedBuf.length > 0) {
      const contentStr = decodedBuf.toString('latin1');
      if (contentStr.includes('BT') && (contentStr.includes('Tj') || contentStr.includes('TJ') || contentStr.includes("'") || contentStr.includes('"'))) {
        const text = extractTextFromContentStream(contentStr);
        if (isMeaningfulText(text)) {
          extractedBlocks.push(text);
        }
      }
    }

    streamRegex.lastIndex = endMarker + 9;
  }

  const combined = extractedBlocks.join('\n\n').trim();
  if (isMeaningfulText(combined)) {
    return { method: usedFlate ? 'flate_text' : 'pdf_text', text: combined };
  }

  return { method: null, text: '' };
}

async function writeManifest(outDir, manifest) {
  const manifestPath = path.join(outDir, 'manifest.json');
  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifestPath;
}

/**
 * Extracts page images or embedded text from a PDF file.
 *
 * Strategies:
 *   1. Fast raw JPEG (FF D8 FF) stream extraction (zero external dependencies)
 *   2. External PDF rasterizer fallback (pdftoppm -> mutool -> gs/gswin64c -> python3 fitz/pdf2image)
 *   3. Embedded text fallback (pdftotext or pure-JS FlateDecode + Tj/TJ extraction)
 *
 * Always writes `manifest.json` in `outDir`.
 * Rejects with a Korean diagnostic error when both imageCount === 0 and textExtracted === false.
 */
export async function extractPdfContent(pdfPath, outDir = null, opts = {}) {
  const absPdfPath = path.resolve(pdfPath);
  const baseName = path.parse(absPdfPath).name;
  const absOutDir = path.resolve(outDir || path.join(path.dirname(absPdfPath), `${baseName}_pages`));
  const mode = opts.mode || 'auto'; // 'auto' | 'jpeg' | 'render' | 'text'
  const dpi = Number(opts.dpi) || DEFAULT_DPI;
  const env = opts.env || process.env;
  const skipExternalRenderers = Boolean(opts.skipExternalRenderers);

  let buf;
  try {
    buf = await fs.readFile(absPdfPath);
  } catch (err) {
    throw new Error(`PDF 파일을 읽을 수 없습니다: ${absPdfPath} (${err.message})`);
  }

  await fs.mkdir(absOutDir, { recursive: true });
  await cleanPreviousOutputs(absOutDir);

  let method = 'none';
  let imageCount = 0;
  let textExtracted = false;
  let textFile = null;

  if (buf.length > 0) {
    // Strategy 1: Raw JPEG streams (skip when mode === 'render' or 'text')
    if (mode === 'auto' || mode === 'jpeg') {
      imageCount = await extractJpegsFromPdf(buf, absOutDir);
      if (imageCount > 0) {
        method = 'raw_jpeg';
      }
    }

    // Strategy 2: External PDF rasterizer fallback
    if (imageCount === 0 && (mode === 'auto' || mode === 'render') && !skipExternalRenderers) {
      const rendered = await rasterizeWithExternalRenderer(absPdfPath, absOutDir, { dpi, env });
      if (rendered.imageCount > 0) {
        method = rendered.method;
        imageCount = rendered.imageCount;
      }
    }

    // Strategy 3: Embedded text extraction (pdftotext / pure-JS FlateDecode)
    if (imageCount === 0 && (mode === 'auto' || mode === 'text')) {
      const extracted = await extractEmbeddedText(absPdfPath, buf, { skipExternalRenderers, env });
      if (extracted.method && isMeaningfulText(extracted.text)) {
        method = extracted.method;
        textExtracted = true;
        textFile = path.join(absOutDir, 'extracted_text.txt');
        await fs.writeFile(textFile, `${extracted.text}\n`, 'utf8');
      }
    }
  }

  const manifest = {
    pdfPath: absPdfPath,
    outDir: absOutDir,
    method,
    imageCount,
    textExtracted,
    textFile,
    createdAt: new Date().toISOString(),
  };

  await writeManifest(absOutDir, manifest);

  if (imageCount === 0 && !textExtracted) {
    throw new Error(`${POPPLER_INSTALL_GUIDE}\n대상 파일: ${absPdfPath}`);
  }

  return manifest;
}

export function parseCliArgs(argv) {
  const args = { pdfPath: null, outDir: null, mode: 'auto', dpi: DEFAULT_DPI, help: false };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      args.help = true;
    } else if (token === '--out' || token === '-o') {
      args.outDir = argv[++i] || null;
    } else if (token.startsWith('--out=')) {
      args.outDir = token.slice('--out='.length);
    } else if (token === '--mode') {
      args.mode = argv[++i] || 'auto';
    } else if (token.startsWith('--mode=')) {
      args.mode = token.slice('--mode='.length);
    } else if (token === '--dpi') {
      args.dpi = Number(argv[++i]) || DEFAULT_DPI;
    } else if (token.startsWith('--dpi=')) {
      args.dpi = Number(token.slice('--dpi='.length)) || DEFAULT_DPI;
    } else if (!token.startsWith('-') && !args.pdfPath) {
      args.pdfPath = token;
    }
  }
  return args;
}

async function main() {
  await loadEnvOptional();
  const cli = parseCliArgs(process.argv.slice(2));

  if (cli.help) {
    console.log(
      '사용법: node scripts/extract_pdf_images.mjs [pdfPath] [--out <dir>] [--mode <auto|jpeg|render|text>] [--dpi <200>]'
    );
    return;
  }

  const inputDir = process.env.BOOKTOVIDEO_RAW_DIR
    ? path.resolve(process.env.BOOKTOVIDEO_RAW_DIR)
    : path.join(ROOT, '01_raw_photos');

  let pdfPath = cli.pdfPath ? path.resolve(cli.pdfPath) : null;
  if (!pdfPath) {
    let entries;
    try {
      entries = await fs.readdir(inputDir);
    } catch {
      console.error(`원본 폴더를 찾을 수 없습니다: ${inputDir}`);
      process.exit(1);
    }
    const pdfs = entries.filter((f) => f.toLowerCase().endsWith('.pdf')).sort();
    if (pdfs.length === 0) {
      console.error(`${inputDir} 폴더에 PDF 파일이 없습니다.`);
      process.exit(1);
    }
    pdfPath = path.join(inputDir, pdfs[pdfs.length - 1]);
  }

  const baseName = path.parse(pdfPath).name;
  const outDir = cli.outDir ? path.resolve(cli.outDir) : path.join(path.dirname(pdfPath), `${baseName}_pages`);

  console.log(`PDF 콘텐츠 추출 중: ${pdfPath} (mode=${cli.mode})`);
  const manifest = await extractPdfContent(pdfPath, outDir, { mode: cli.mode, dpi: cli.dpi });

  if (manifest.imageCount > 0) {
    console.log(
      `완료! [${manifest.method}] 총 ${manifest.imageCount}장의 페이지를 추출했습니다 -> ${manifest.outDir}`
    );
  } else if (manifest.textExtracted) {
    console.log(`완료! [${manifest.method}] 내장 텍스트를 추출했습니다 -> ${manifest.textFile}`);
  }
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return fsSync.realpathSync(process.argv[1]) === fsSync.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
})();

if (isMain) {
  main().catch((err) => {
    console.error('오류:', err.message);
    process.exit(1);
  });
}
