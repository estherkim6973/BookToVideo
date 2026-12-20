import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { extractPdfContent } from '../scripts/extract_pdf_images.mjs';
import { loadEnv as loadBatchOcrEnv, parseArgs as parseBatchOcrArgs } from '../scripts/batch_ocr.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const EXTRACT_SCRIPT = path.join(ROOT, 'scripts', 'extract_pdf_images.mjs');
const BATCH_OCR_SCRIPT = path.join(ROOT, 'scripts', 'batch_ocr.mjs');
const WATCH_PS1 = path.join(ROOT, 'scripts', 'watch_pipeline.ps1');
const LOCAL_OCR_PS1 = path.join(ROOT, 'scripts', 'local_ocr.ps1');

function makeSyntheticJpeg(tagByte) {
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, tagByte, 0x11, 0x22, 0xff, 0xd9,
  ]);
}

function buildPdfWithJpegs(jpegs) {
  const parts = [Buffer.from('%PDF-1.4\n', 'latin1')];
  jpegs.forEach((jpg, idx) => {
    const objNum = idx + 1;
    parts.push(
      Buffer.from(
        `${objNum} 0 obj\n<< /Type /XObject /Subtype /Image /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`,
        'latin1'
      ),
      jpg,
      Buffer.from('\nendstream\nendobj\n', 'latin1')
    );
  });
  parts.push(Buffer.from('%%EOF\n', 'latin1'));
  return Buffer.concat(parts);
}

function buildPdfWithFlateStreams(streams) {
  const parts = [Buffer.from('%PDF-1.4\n', 'latin1')];
  streams.forEach((entry, idx) => {
    const objNum = idx + 1;
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'latin1');
    const compressed = zlib.deflateSync(raw);
    const extraDict = entry.extraDict ? ` ${entry.extraDict}` : '';
    parts.push(
      Buffer.from(
        `${objNum} 0 obj\n<< /Filter /FlateDecode${extraDict} /Length ${compressed.length} >>\nstream\n`,
        'latin1'
      ),
      compressed,
      Buffer.from('\nendstream\nendobj\n', 'latin1')
    );
  });
  parts.push(Buffer.from('%%EOF\n', 'latin1'));
  return Buffer.concat(parts);
}

async function withTempDir(fn) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'booktovideo-pdf-test-'));
  try {
    return await fn(tmpDir);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

test('Strategy 1: extracts embedded raw JPEG (FF D8 FF ... FF D9) streams and writes manifest.json', async () => {
  await withTempDir(async (tmpDir) => {
    const jpg1 = makeSyntheticJpeg(0xa1);
    const jpg2 = makeSyntheticJpeg(0xb2);
    const pdfPath = path.join(tmpDir, 'scan_jpeg.pdf');
    const outDir = path.join(tmpDir, 'out_jpeg');
    await fs.writeFile(pdfPath, buildPdfWithJpegs([jpg1, jpg2]));

    const manifest = await extractPdfContent(pdfPath, outDir);

    assert.equal(manifest.method, 'raw_jpeg');
    assert.equal(manifest.imageCount, 2);
    assert.equal(manifest.textExtracted, false);
    assert.equal(manifest.textFile, null);
    assert.equal(manifest.pdfPath, path.resolve(pdfPath));
    assert.equal(manifest.outDir, path.resolve(outDir));
    assert.ok(manifest.createdAt);

    const out1 = await fs.readFile(path.join(outDir, 'page_001.jpg'));
    const out2 = await fs.readFile(path.join(outDir, 'page_002.jpg'));
    assert.deepEqual(out1, jpg1);
    assert.deepEqual(out2, jpg2);

    const diskManifest = JSON.parse(await fs.readFile(path.join(outDir, 'manifest.json'), 'utf8'));
    assert.deepEqual(diskManifest, manifest);

    // Verify CLI invocation also succeeds with --out
    const cliOut = path.join(tmpDir, 'cli_jpeg');
    const { stdout } = await execFileAsync('node', [EXTRACT_SCRIPT, pdfPath, '--out', cliOut]);
    assert.match(stdout, /raw_jpeg/);
    assert.match(stdout, /2장/);
    const cliManifest = JSON.parse(await fs.readFile(path.join(cliOut, 'manifest.json'), 'utf8'));
    assert.equal(cliManifest.imageCount, 2);
  });
});

test('Strategy 2: rasterizes PDF via detected external pdftoppm and normalizes output to page_001.jpg', async () => {
  if (process.platform === 'win32') return; // POSIX shell shim test

  await withTempDir(async (tmpDir) => {
    // Create a PDF with FlateDecode image stream (0 raw JPEGs, 0 text)
    const pdfPath = path.join(tmpDir, 'scan_png.pdf');
    const outDir = path.join(tmpDir, 'out_render');
    await fs.writeFile(
      pdfPath,
      buildPdfWithFlateStreams([{ extraDict: '/Type /XObject /Subtype /Image', data: Buffer.from([1, 2, 3, 4]) }])
    );

    // Create a mock pdftoppm executable in a temp bin directory
    const mockBin = path.join(tmpDir, 'mock_bin');
    await fs.mkdir(mockBin, { recursive: true });
    const mockPdftoppm = path.join(mockBin, 'pdftoppm');
    await fs.writeFile(
      mockPdftoppm,
      [
        '#!/bin/sh',
        'PREFIX="$5"',
        'printf "\\377\\330\\377\\340MOCK1\\377\\331" > "${PREFIX}-1.jpg"',
        'printf "\\377\\330\\377\\340MOCK2\\377\\331" > "${PREFIX}-2.jpg"',
      ].join('\n'),
      'utf8'
    );
    await fs.chmod(mockPdftoppm, 0o755);

    const customEnv = { ...process.env, PATH: `${mockBin}:${process.env.PATH || ''}` };
    const manifest = await extractPdfContent(pdfPath, outDir, { env: customEnv });

    assert.equal(manifest.method, 'pdftoppm');
    assert.equal(manifest.imageCount, 2);
    assert.equal(manifest.textExtracted, false);
    assert.equal(manifest.textFile, null);

    const files = (await fs.readdir(outDir)).sort();
    assert.ok(files.includes('page_001.jpg'));
    assert.ok(files.includes('page_002.jpg'));
    assert.ok(files.includes('manifest.json'));

    // Also verify --mode=render forces Strategy 2 even on a PDF with raw JPEGs
    const jpegPdf = path.join(tmpDir, 'has_jpeg.pdf');
    const forceRenderOut = path.join(tmpDir, 'force_render');
    await fs.writeFile(jpegPdf, buildPdfWithJpegs([makeSyntheticJpeg(0xc3)]));
    const forcedManifest = await extractPdfContent(jpegPdf, forceRenderOut, { mode: 'render', env: customEnv });
    assert.equal(forcedManifest.method, 'pdftoppm');
    assert.equal(forcedManifest.imageCount, 2);
  });
});

test('Strategy 3: decompresses FlateDecode text streams (Tj/TJ/UTF-16BE) into extracted_text.txt', async () => {
  await withTempDir(async (tmpDir) => {
    const pdfPath = path.join(tmpDir, 'text_layer.pdf');
    const outDir = path.join(tmpDir, 'out_text');
    const stream1 = 'BT /F1 12 Tf 72 720 Td (Hello BookToVideo) Tj T* [(Book) -200 (Pipeline)] TJ ET';
    // <FEFFAC00B098B2E4> is UTF-16BE for "가나다"
    const stream2 = 'BT /F2 12 Tf (Escaped \\(Parens\\)) Tj T* <FEFFAC00B098B2E4> Tj ET';
    await fs.writeFile(pdfPath, buildPdfWithFlateStreams([{ data: stream1 }, { data: stream2 }]));

    const manifest = await extractPdfContent(pdfPath, outDir, { skipExternalRenderers: true });

    assert.equal(manifest.method, 'flate_text');
    assert.equal(manifest.imageCount, 0);
    assert.equal(manifest.textExtracted, true);
    assert.equal(manifest.textFile, path.join(outDir, 'extracted_text.txt'));

    const extracted = await fs.readFile(manifest.textFile, 'utf8');
    assert.match(extracted, /Hello BookToVideo/);
    assert.match(extracted, /Book Pipeline/);
    assert.match(extracted, /Escaped \(Parens\)/);
    assert.match(extracted, /가나다/);

    const diskManifest = JSON.parse(await fs.readFile(path.join(outDir, 'manifest.json'), 'utf8'));
    assert.equal(diskManifest.textExtracted, true);
    assert.equal(diskManifest.imageCount, 0);

    // Verify CLI works with --mode=text
    const cliOut = path.join(tmpDir, 'cli_text');
    const { stdout } = await execFileAsync('node', [EXTRACT_SCRIPT, pdfPath, '--out', cliOut, '--mode=text']);
    assert.match(stdout, /내장 텍스트를 추출/);
    const cliText = await fs.readFile(path.join(cliOut, 'extracted_text.txt'), 'utf8');
    assert.match(cliText, /Hello BookToVideo/);
  });
});

test('Failure case: empty or corrupt PDF rejects and CLI exits non-zero with Poppler diagnostic', async () => {
  await withTempDir(async (tmpDir) => {
    const emptyPdf = path.join(tmpDir, 'empty.pdf');
    const corruptPdf = path.join(tmpDir, 'corrupt.pdf');
    const flateImageOnlyPdf = path.join(tmpDir, 'flate_img_only.pdf');
    await fs.writeFile(emptyPdf, Buffer.alloc(0));
    await fs.writeFile(corruptPdf, Buffer.from('%PDF-1.4\nnot-a-real-stream-garbage\n%%EOF\n', 'utf8'));
    await fs.writeFile(
      flateImageOnlyPdf,
      buildPdfWithFlateStreams([{ extraDict: '/Type /XObject /Subtype /Image', data: Buffer.from([9, 8, 7, 6]) }])
    );

    const outEmpty = path.join(tmpDir, 'out_empty');
    await assert.rejects(
      () => extractPdfContent(emptyPdf, outEmpty, { skipExternalRenderers: true }),
      (err) => {
        assert.match(err.message, /pdftoppm|Poppler/i);
        assert.match(err.message, /0장/);
        return true;
      }
    );
    const emptyManifest = JSON.parse(await fs.readFile(path.join(outEmpty, 'manifest.json'), 'utf8'));
    assert.equal(emptyManifest.imageCount, 0);
    assert.equal(emptyManifest.textExtracted, false);
    assert.equal(emptyManifest.method, 'none');

    const outFlateImg = path.join(tmpDir, 'out_flate_img');
    await assert.rejects(
      () => extractPdfContent(flateImageOnlyPdf, outFlateImg, { skipExternalRenderers: true }),
      /Poppler|pdftoppm/i
    );

    // CLI must exit with non-zero code (not silently 0!)
    const cliOut = path.join(tmpDir, 'cli_corrupt');
    await assert.rejects(
      () => execFileAsync('node', [EXTRACT_SCRIPT, corruptPdf, '--out', cliOut]),
      (err) => {
        assert.notEqual(err.code, 0);
        assert.match(err.stderr, /Poppler|pdftoppm/i);
        return true;
      }
    );
  });
});

test('scripts/batch_ocr.mjs & extract_pdf_images.mjs pass node --check, load ~/.booktovideo.env first, and support --input/--out', async () => {
  await execFileAsync('node', ['--check', EXTRACT_SCRIPT]);
  await execFileAsync('node', ['--check', BATCH_OCR_SCRIPT]);

  await withTempDir(async (tmpDir) => {
    const fakeHome = path.join(tmpDir, 'home');
    const fakeRoot = path.join(tmpDir, 'repo');
    await fs.mkdir(fakeHome, { recursive: true });
    await fs.mkdir(fakeRoot, { recursive: true });

    await fs.writeFile(
      path.join(fakeHome, '.booktovideo.env'),
      'GEMINI_API_KEY=from_home_env\nBOOKTOVIDEO_RAW_DIR=/drive/raw_photos\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(fakeRoot, '.env'),
      'GEMINI_API_KEY=from_root_env\nGEMINI_MODEL=gemini-custom-fallback\n',
      'utf8'
    );

    const envObj = {};
    await loadBatchOcrEnv({ homeDir: fakeHome, rootDir: fakeRoot, env: envObj });
    assert.equal(envObj.GEMINI_API_KEY, 'from_home_env', '~/.booktovideo.env must take precedence over ROOT/.env');
    assert.equal(envObj.GEMINI_MODEL, 'gemini-custom-fallback', 'ROOT/.env should still supply fallback keys');
    assert.equal(envObj.BOOKTOVIDEO_RAW_DIR, '/drive/raw_photos');

    const customArgs = parseBatchOcrArgs(['--input', path.join(tmpDir, 'book03_pages'), '--out', path.join(tmpDir, '03_심청전')], envObj, fakeRoot);
    assert.equal(customArgs.inputDir, path.resolve(tmpDir, 'book03_pages'));
    assert.equal(customArgs.outDir, path.resolve(tmpDir, '03_심청전'));
    assert.equal(customArgs.mergedFile, path.resolve(tmpDir, '03_심청전', 'full_book.txt'));

    const defaultArgs = parseBatchOcrArgs([], envObj, fakeRoot);
    assert.equal(defaultArgs.inputDir, path.resolve('/drive/raw_photos'));
  });
});

test('PowerShell scripts (watch_pipeline.ps1 & local_ocr.ps1) static verification', async () => {
  const watchSrc = await fs.readFile(WATCH_PS1, 'utf8');
  const localOcrSrc = await fs.readFile(LOCAL_OCR_PS1, 'utf8');

  // 1. Zero hardcoded "minji" paths
  assert.doesNotMatch(watchSrc, /minji/i, 'watch_pipeline.ps1 must not contain hardcoded minji path');
  assert.doesNotMatch(localOcrSrc, /minji/i, 'local_ocr.ps1 must not contain hardcoded minji path');

  // 2. Dynamic $RepoRoot from $PSScriptRoot and BOOKTOVIDEO_RAW_DIR support
  assert.match(watchSrc, /\$RepoRoot\s*=\s*Split-Path\s+-Parent\s+\$PSScriptRoot/);
  assert.match(localOcrSrc, /\$RepoRoot\s*=\s*Split-Path\s+-Parent\s+\$PSScriptRoot/);
  assert.match(watchSrc, /BOOKTOVIDEO_RAW_DIR/);
  assert.match(watchSrc, /\.booktovideo\.env/);

  // 3. Sequential NN_<slug> folder helper & README_INDEX.md updater
  assert.match(watchSrc, /function\s+Get-NextBookFolderName\b/);
  assert.match(watchSrc, /function\s+Update-OcrIndex\b/);
  assert.match(watchSrc, /README_INDEX\.md/);

  // 4. Exit code checks & manifest.json / extracted_text.txt handling
  assert.match(watchSrc, /\$LASTEXITCODE/);
  assert.match(watchSrc, /manifest\.json/);
  assert.match(watchSrc, /textExtracted/);
  assert.match(watchSrc, /extracted_text\.txt/);

  // 5. No standalone overwrite bug and isolated batch staging for loose images
  assert.doesNotMatch(watchSrc, /standalone/i, 'watch_pipeline.ps1 must not overwrite a standalone folder');
  assert.match(watchSrc, /batch_\$\{batchStamp\}/);
  assert.match(watchSrc, /photos_\$\{batchStamp\}/);
  assert.doesNotMatch(
    watchSrc,
    /local_ocr\.ps1"\s+-InputDir\s+\$WatchDir\b/,
    'watch_pipeline.ps1 must never pass raw $WatchDir directly to local_ocr.ps1'
  );

  // 6. Basic balanced brace check for both PowerShell scripts
  for (const [name, src] of [
    ['watch_pipeline.ps1', watchSrc],
    ['local_ocr.ps1', localOcrSrc],
  ]) {
    const opens = (src.match(/\{/g) || []).length;
    const closes = (src.match(/\}/g) || []).length;
    assert.equal(opens, closes, `${name} should have balanced curly braces`);
  }
});
