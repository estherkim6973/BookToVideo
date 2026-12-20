import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  ROOT,
  loadBooks,
  discoverOcrBooks,
  getBook,
  addBook,
  resolveStoragePaths,
  getDriveSeparationInfo,
  romanizeKorean,
} from '../scripts/book_registry.mjs';
import { createStudioServer } from '../web/server.mjs';
import { runPipeline, runAllPipelines } from '../scripts/run_pipeline.mjs';

const execFileAsync = promisify(execFile);

async function makeTempDir(prefix = 'btv-registry-test-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function seedTempRepo(tmpRoot) {
  const realBooksJson = await fs.readFile(path.join(ROOT, 'books.json'), 'utf8');
  await fs.writeFile(path.join(tmpRoot, 'books.json'), realBooksJson, 'utf8');
  await fs.mkdir(path.join(tmpRoot, '02_ocr_text', '01_소나기'), { recursive: true });
  await fs.mkdir(path.join(tmpRoot, '02_ocr_text', '02_흥부전'), { recursive: true });
  await fs.writeFile(path.join(tmpRoot, '02_ocr_text', '01_소나기', 'full_book.txt'), '소나기 원문 테스트', 'utf8');
  await fs.writeFile(path.join(tmpRoot, '02_ocr_text', '02_흥부전', 'full_book.txt'), '흥부전 원문 테스트', 'utf8');
}

test('loads sonagi and heungbu from repo books.json preserving exact metadata and paths', async () => {
  const books = await loadBooks(ROOT, { ignoreHomeEnv: true, env: {} });
  const sonagi = books.find((b) => b.id === 'sonagi');
  const heungbu = books.find((b) => b.id === 'heungbu');

  assert.ok(sonagi, 'sonagi must be loaded from books.json');
  assert.ok(heungbu, 'heungbu must be loaded from books.json');

  assert.equal(sonagi.source, 'config');
  assert.equal(sonagi.title, '황순원 「소나기」 3분 감성 요약·해설 | 수채화 스토리텔링');
  assert.match(sonagi.description, /황순원 「소나기」/);
  assert.equal(sonagi.tagsCsv, '소나기,황순원,한국문학,단편소설,스토리텔링,수채화');
  assert.equal(sonagi.ttsTarget, 'sonagi_full');
  assert.equal(sonagi.artStyle, '따뜻한 수채화 동화책풍');
  assert.equal(sonagi.copyrightType, 'modern_copyrighted');
  assert.equal(sonagi.ocrFile, path.join(ROOT, '02_ocr_text', '01_소나기', 'full_book.txt'));
  assert.equal(sonagi.scriptFile, path.join(ROOT, '03_scripts', 'sonagi_full_script.md'));
  assert.equal(sonagi.imagesDir, path.join(ROOT, '05_export_for_edit', 'sonagi_pilot'));
  assert.equal(sonagi.audioPath, path.join(ROOT, '06_voice_and_bgm', 'sonagi_full_gemini_tts.wav'));
  assert.equal(sonagi.tracksDir, path.join(ROOT, '06_voice_and_bgm', 'sonagi_drama_tracks'));
  assert.equal(sonagi.srtPath, path.join(ROOT, '07_subtitles', 'subtitles_sonagi_pilot.srt'));
  assert.equal(sonagi.outPath, path.join(ROOT, '08_final_video', 'sonagi_pilot.mp4'));

  assert.equal(heungbu.source, 'config');
  assert.equal(heungbu.title, '작가 미상 「흥부전」 3분 코믹 요약 | 한국 전래동화 만화풍');
  assert.match(heungbu.description, /작가 미상 「흥부전」/);
  assert.equal(heungbu.tagsCsv, '흥부전,놀부,전래동화,한국고전,스토리텔링,만화');
  assert.equal(heungbu.ttsTarget, 'heungbu');
  assert.equal(heungbu.artStyle, '경쾌한 한국 전래동화 만화풍');
  assert.equal(heungbu.copyrightType, 'public_domain');
  assert.equal(heungbu.ocrFile, path.join(ROOT, '02_ocr_text', '02_흥부전', 'full_book.txt'));
  assert.equal(heungbu.scriptFile, path.join(ROOT, '03_scripts', 'heungbu_full_script.md'));
  assert.equal(heungbu.imagesDir, path.join(ROOT, '05_export_for_edit', 'heungbu_pilot'));
  assert.equal(heungbu.audioPath, path.join(ROOT, '06_voice_and_bgm', 'heungbu_gemini_tts.wav'));
  assert.equal(heungbu.tracksDir, path.join(ROOT, '06_voice_and_bgm', 'heungbu_tracks'));
  assert.equal(heungbu.srtPath, path.join(ROOT, '07_subtitles', 'subtitles_heungbu_pilot.srt'));
  assert.equal(heungbu.outPath, path.join(ROOT, '08_final_video', 'heungbu_pilot.mp4'));
});

test('getBook resolves by ID, OCR folder name, number prefix, and Korean title', async () => {
  const opts = { ignoreHomeEnv: true, env: {} };
  assert.equal((await getBook('sonagi', ROOT, opts))?.id, 'sonagi');
  assert.equal((await getBook('01_소나기', ROOT, opts))?.id, 'sonagi');
  assert.equal((await getBook('01', ROOT, opts))?.id, 'sonagi');
  assert.equal((await getBook('1', ROOT, opts))?.id, 'sonagi');
  assert.equal((await getBook('소나기', ROOT, opts))?.id, 'sonagi');

  assert.equal((await getBook('heungbu', ROOT, opts))?.id, 'heungbu');
  assert.equal((await getBook('02_흥부전', ROOT, opts))?.id, 'heungbu');
  assert.equal((await getBook('02', ROOT, opts))?.id, 'heungbu');
  assert.equal((await getBook('흥부전', ROOT, opts))?.id, 'heungbu');

  assert.equal(await getBook('nonexistent_book', ROOT, opts), null);
});

test('auto-discovers temporary 02_ocr_text/03_심청전/full_book.txt with zero code edits', async () => {
  const tmpRoot = await makeTempDir();
  try {
    await seedTempRepo(tmpRoot);
    const simDir = path.join(tmpRoot, '02_ocr_text', '03_심청전');
    await fs.mkdir(simDir, { recursive: true });
    await fs.writeFile(path.join(simDir, 'full_book.txt'), '심청이 공양미 삼백 석에 몸을 팔아...', 'utf8');

    const opts = { ignoreHomeEnv: true, env: {} };
    const discovered = await discoverOcrBooks(tmpRoot, opts);
    assert.equal(discovered.length, 1, 'only unlisted 03_심청전 should be discovered');

    const sim = discovered[0];
    assert.equal(sim.source, 'discovered');
    assert.equal(sim.number, '03');
    assert.equal(sim.ocrFolder, '03_심청전');
    assert.equal(sim.id, romanizeKorean('심청전'));
    assert.equal(sim.id, 'simcheongjeon');
    assert.equal(sim.shortTitle, '「심청전」');
    assert.match(sim.title, /심청전/);
    assert.match(sim.description, /심청전/);
    assert.ok(sim.tags.includes('심청전'));
    assert.equal(sim.ocrFile, path.join(tmpRoot, '02_ocr_text', '03_심청전', 'full_book.txt'));
    assert.equal(sim.scriptFile, path.join(tmpRoot, '03_scripts', 'simcheongjeon_full_script.md'));
    assert.equal(sim.imagesDir, path.join(tmpRoot, '05_export_for_edit', 'simcheongjeon_pilot'));
    assert.equal(sim.audioPath, path.join(tmpRoot, '06_voice_and_bgm', 'simcheongjeon_gemini_tts.wav'));
    assert.equal(sim.srtPath, path.join(tmpRoot, '07_subtitles', 'subtitles_simcheongjeon_pilot.srt'));
    assert.equal(sim.outPath, path.join(tmpRoot, '08_final_video', 'simcheongjeon_pilot.mp4'));

    const allBooks = await loadBooks(tmpRoot, opts);
    assert.equal(allBooks.length, 3);
    assert.deepEqual(
      allBooks.map((b) => b.id),
      ['sonagi', 'heungbu', 'simcheongjeon']
    );

    // getBook resolves discovered book by ID, folder name, number prefix, or Korean title
    assert.equal((await getBook('03', tmpRoot, opts))?.id, 'simcheongjeon');
    assert.equal((await getBook('03_심청전', tmpRoot, opts))?.id, 'simcheongjeon');
    assert.equal((await getBook('심청전', tmpRoot, opts))?.id, 'simcheongjeon');
    assert.equal((await getBook('simcheongjeon', tmpRoot, opts))?.id, 'simcheongjeon');
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('resolves BOOKTOVIDEO_RAW_DIR and BOOKTOVIDEO_FINAL_DIR overrides from env and .booktovideo.env', async () => {
  const tmpRoot = await makeTempDir();
  const driveRaw = path.join(tmpRoot, 'mock_drive', '01_raw_photos');
  const driveFinal = path.join(tmpRoot, 'mock_drive', '08_final_video');
  const envFile = path.join(tmpRoot, '.booktovideo.env');

  try {
    await seedTempRepo(tmpRoot);
    await fs.mkdir(driveRaw, { recursive: true });
    await fs.mkdir(driveFinal, { recursive: true });
    await fs.writeFile(
      envFile,
      [
        '# Test env file',
        `BOOKTOVIDEO_RAW_DIR="${driveRaw}"`,
        `BOOKTOVIDEO_FINAL_DIR="${driveFinal}"`,
      ].join('\n'),
      'utf8'
    );

    // 1. Loaded from envFile (.booktovideo.env)
    const storageFromFile = await resolveStoragePaths(tmpRoot, { envFile, env: {} });
    assert.equal(storageFromFile.rawDir, driveRaw);
    assert.equal(storageFromFile.finalDir, driveFinal);
    assert.equal(storageFromFile.rawDirSource, 'env');
    assert.equal(storageFromFile.finalDirSource, 'env');

    const sonagi = await getBook('sonagi', tmpRoot, { envFile, env: {} });
    assert.equal(sonagi.outPath, path.join(driveFinal, 'sonagi_pilot.mp4'));
    assert.equal(sonagi.reportPath, path.join(driveFinal, 'sonagi_pipeline_report.json'));

    const driveInfo = await getDriveSeparationInfo(tmpRoot, { envFile, env: {} });
    assert.equal(driveInfo.driveSeparated, true);
    assert.equal(driveInfo.gitInsideDriveWarning, false);
    assert.equal(driveInfo.rawDir, driveRaw);
    assert.equal(driveInfo.finalDir, driveFinal);

    // 2. Runtime process.env overrides envFile
    const overrideFinal = path.join(tmpRoot, 'override_final');
    const storageOverride = await resolveStoragePaths(tmpRoot, {
      envFile,
      env: { BOOKTOVIDEO_FINAL_DIR: overrideFinal },
    });
    assert.equal(storageOverride.rawDir, driveRaw);
    assert.equal(storageOverride.finalDir, overrideFinal);

    // 3. Detects .git inside Google Drive warning
    const fakeDriveRepo = path.join(tmpRoot, 'Google Drive', 'BookToVideo');
    await fs.mkdir(path.join(fakeDriveRepo, '.git'), { recursive: true });
    const warnInfo = await getDriveSeparationInfo(fakeDriveRepo, { ignoreHomeEnv: true, env: {} });
    assert.equal(warnInfo.gitInsideDriveWarning, true);
    assert.equal(warnInfo.driveSeparated, false);
    assert.ok(warnInfo.warningMessage && warnInfo.warningMessage.includes('Google Drive'));
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('addBook validates, persists to books.json in temp root, and prevents duplicates', async () => {
  const tmpRoot = await makeTempDir();
  try {
    await seedTempRepo(tmpRoot);
    await fs.mkdir(path.join(tmpRoot, '02_ocr_text', '03_심청전'), { recursive: true });
    await fs.writeFile(path.join(tmpRoot, '02_ocr_text', '03_심청전', 'full_book.txt'), '심청전 본문', 'utf8');

    const opts = { ignoreHomeEnv: true, env: {} };

    // Validation failures
    await assert.rejects(
      () => addBook({ id: 'bad id!', title: '제목', ocrFile: '02_ocr_text/03_심청전/full_book.txt' }, tmpRoot, opts),
      (err) => err.code === 'VALIDATION_ERROR'
    );
    await assert.rejects(
      () => addBook({ id: 'all', title: '제목', ocrFile: '02_ocr_text/03_심청전/full_book.txt' }, tmpRoot, opts),
      (err) => err.code === 'VALIDATION_ERROR'
    );
    await assert.rejects(
      () => addBook({ id: 'simcheong', title: '', ocrFile: '02_ocr_text/03_심청전/full_book.txt' }, tmpRoot, opts),
      (err) => err.code === 'VALIDATION_ERROR'
    );

    // Valid persistence
    const created = await addBook(
      {
        id: 'simcheong',
        title: '작가 미상 「심청전」 3분 감동 요약 | 한국화 수묵풍',
        ocrFile: '02_ocr_text/03_심청전/full_book.txt',
        artStyle: '한국화 수묵 담채풍',
        copyrightType: 'public_domain',
      },
      tmpRoot,
      opts
    );

    assert.equal(created.id, 'simcheong');
    assert.equal(created.number, '03');
    assert.equal(created.source, 'config');
    assert.equal(created.artStyle, '한국화 수묵 담채풍');

    // Persisted in books.json and no longer reported as undiscovered
    const rawDisk = JSON.parse(await fs.readFile(path.join(tmpRoot, 'books.json'), 'utf8'));
    assert.equal(rawDisk.books.length, 3);
    assert.equal(rawDisk.books[2].id, 'simcheong');

    const undiscovered = await discoverOcrBooks(tmpRoot, opts);
    assert.equal(undiscovered.length, 0);

    // Duplicate rejected
    await assert.rejects(
      () =>
        addBook(
          {
            id: 'simcheong',
            title: '중복 테스트',
            ocrFile: '02_ocr_text/03_심청전/full_book.txt',
          },
          tmpRoot,
          opts
        ),
      (err) => err.code === 'DUPLICATE_BOOK'
    );
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('CLI: book_registry.mjs and run_pipeline.mjs --list work cleanly', async () => {
  const { stdout: listOut } = await execFileAsync(process.execPath, [
    path.join(ROOT, 'scripts', 'run_pipeline.mjs'),
    '--list',
  ]);
  assert.match(listOut, /sonagi/);
  assert.match(listOut, /heungbu/);
  assert.match(listOut, /\[설정됨\]/);

  const { stdout: regListOut } = await execFileAsync(process.execPath, [
    path.join(ROOT, 'scripts', 'book_registry.mjs'),
    'list',
  ]);
  assert.match(regListOut, /sonagi/);
  assert.match(regListOut, /heungbu/);

  const { stdout: discoverOut } = await execFileAsync(process.execPath, [
    path.join(ROOT, 'scripts', 'book_registry.mjs'),
    'discover',
  ]);
  assert.ok(discoverOut.length > 0);

  // CLI add against isolated temp root
  const tmpRoot = await makeTempDir();
  try {
    await seedTempRepo(tmpRoot);
    const { stdout: addOut } = await execFileAsync(process.execPath, [
      path.join(ROOT, 'scripts', 'book_registry.mjs'),
      'add',
      '--id', 'chunhyang',
      '--title', '「춘향전」 스토리텔링 요약',
      '--ocr', '02_ocr_text/04_춘향전/full_book.txt',
      '--style', '전통 민화풍',
      '--root', tmpRoot,
    ]);
    assert.match(addOut, /chunhyang/);
    const reloaded = await getBook('chunhyang', tmpRoot, { ignoreHomeEnv: true, env: {} });
    assert.equal(reloaded?.artStyle, '전통 민화풍');
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('web/server.mjs serves /api/status, /api/books, POST /api/books, and Drive-aware /api/upload-raw', async () => {
  const tmpRoot = await makeTempDir();
  const driveRaw = path.join(tmpRoot, 'drive_raw');
  const driveFinal = path.join(tmpRoot, 'drive_final');

  await seedTempRepo(tmpRoot);
  await fs.mkdir(path.join(tmpRoot, '02_ocr_text', '03_심청전'), { recursive: true });
  await fs.writeFile(path.join(tmpRoot, '02_ocr_text', '03_심청전', 'full_book.txt'), '심청전', 'utf8');
  await fs.mkdir(driveRaw, { recursive: true });
  await fs.mkdir(driveFinal, { recursive: true });

  const server = createStudioServer({
    rootDir: tmpRoot,
    envOptions: {
      ignoreHomeEnv: true,
      env: {
        BOOKTOVIDEO_RAW_DIR: driveRaw,
        BOOKTOVIDEO_FINAL_DIR: driveFinal,
      },
    },
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // GET /api/status
    const statusRes = await fetch(`${baseUrl}/api/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.environment.driveSeparated, true);
    assert.equal(statusJson.environment.rawDir, driveRaw);
    assert.equal(statusJson.environment.finalDir, driveFinal);
    assert.equal(statusJson.environment.gitInsideDriveWarning, false);
    assert.ok(statusJson.works.sonagi);
    assert.ok(statusJson.works.heungbu);
    assert.ok(statusJson.works.simcheongjeon);

    // GET /api/books
    const booksRes = await fetch(`${baseUrl}/api/books`);
    assert.equal(booksRes.status, 200);
    const booksJson = await booksRes.json();
    assert.equal(booksJson.total, 3);
    assert.equal(booksJson.configuredCount, 2);
    assert.equal(booksJson.discoveredCount, 1);

    // POST /api/books (valid)
    const createRes = await fetch(`${baseUrl}/api/books`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'honggildong',
        title: '허균 「홍길동전」 요약',
        ocrFile: '02_ocr_text/04_홍길동전/full_book.txt',
        artStyle: '역동적 수묵 만화풍',
      }),
    });
    assert.equal(createRes.status, 201);
    const createJson = await createRes.json();
    assert.equal(createJson.ok, true);
    assert.equal(createJson.book.id, 'honggildong');

    // POST /api/books (duplicate -> 409)
    const dupRes = await fetch(`${baseUrl}/api/books`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'honggildong',
        title: '중복',
        ocrFile: '02_ocr_text/04_홍길동전/full_book.txt',
      }),
    });
    assert.equal(dupRes.status, 409);

    // POST /api/upload-raw writes into BOOKTOVIDEO_RAW_DIR
    const sampleBytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const uploadRes = await fetch(`${baseUrl}/api/upload-raw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'test_page_01.jpg',
        base64: sampleBytes.toString('base64'),
      }),
    });
    assert.equal(uploadRes.status, 200);
    const uploadJson = await uploadRes.json();
    assert.equal(uploadJson.ok, true);
    assert.equal(uploadJson.rawDir, driveRaw);
    const written = await fs.readFile(path.join(driveRaw, 'test_page_01.jpg'));
    assert.deepEqual(written, sampleBytes);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('owned scripts contain no hardcoded minji paths and setup_drive_separation.ps1 defaults safely to DryRun', async () => {
  const files = [
    path.join(ROOT, 'scripts', 'book_registry.mjs'),
    path.join(ROOT, 'scripts', 'run_pipeline.mjs'),
    path.join(ROOT, 'web', 'server.mjs'),
    path.join(ROOT, 'scripts', 'setup_drive_separation.ps1'),
  ];
  for (const f of files) {
    const content = await fs.readFile(f, 'utf8');
    assert.equal(/minji/i.test(content), false, `hardcoded username found in ${f}`);
  }

  const ps1 = await fs.readFile(path.join(ROOT, 'scripts', 'setup_drive_separation.ps1'), 'utf8');
  assert.match(ps1, /\[switch\]\$Apply/);
  assert.match(ps1, /\[switch\]\$DryRun/);
  assert.match(ps1, /\$isApply\s*=\s*\$Apply\.IsPresent\s*-and\s*\(-not\s*\$DryRun\.IsPresent\)/);
  assert.match(ps1, /BOOKTOVIDEO_RAW_DIR/);
  assert.match(ps1, /BOOKTOVIDEO_FINAL_DIR/);
});

test('runAllPipelines skips OCR-only newly discovered books cleanly instead of crashing', async () => {
  const tmpRoot = await makeTempDir();
  try {
    await seedTempRepo(tmpRoot);
    await fs.mkdir(path.join(tmpRoot, '02_ocr_text', '03_심청전'), { recursive: true });
    await fs.writeFile(path.join(tmpRoot, '02_ocr_text', '03_심청전', 'full_book.txt'), '심청전 OCR 텍스트', 'utf8');

    // None of the books have scripts in tmpRoot, so all 3 should be cleanly skipped (0 crashes!)
    const result = await runAllPipelines({ rootDir: tmpRoot });
    assert.equal(result.completed.length, 0);
    assert.equal(result.skipped.length, 3);
    assert.deepEqual(
      result.skipped.map((s) => s.id),
      ['sonagi', 'heungbu', 'simcheongjeon']
    );
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('getDriveSeparationInfo detects symlink/junction separated media directories', async () => {
  const tmpRoot = await makeTempDir();
  const extDrive = await makeTempDir('btv-ext-drive-');
  try {
    await fs.mkdir(path.join(extDrive, '01_raw_photos'), { recursive: true });
    await fs.mkdir(path.join(extDrive, '08_final_video'), { recursive: true });
    await fs.symlink(path.join(extDrive, '01_raw_photos'), path.join(tmpRoot, '01_raw_photos'));
    await fs.symlink(path.join(extDrive, '08_final_video'), path.join(tmpRoot, '08_final_video'));

    const info = await getDriveSeparationInfo(tmpRoot, { ignoreHomeEnv: true, env: {} });
    assert.equal(info.driveSeparated, true);
    assert.equal(info.rawDirSource, 'junction');
    assert.equal(info.finalDirSource, 'junction');
    assert.equal(info.gitInsideDriveWarning, false);
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
    await fs.rm(extDrive, { recursive: true, force: true });
  }
});

async function startMockYouTubeServer() {
  const captured = {
    uploadInitMeta: null,
    putBytes: 0,
    captionBody: '',
  };

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);

    if (req.method === 'POST' && req.url.startsWith('/videos?uploadType=resumable')) {
      captured.uploadInitMeta = JSON.parse(body.toString('utf8'));
      const addr = server.address();
      res.writeHead(200, {
        Location: `http://127.0.0.1:${addr.port}/upload-session/123`,
      });
      res.end();
      return;
    }

    if (req.method === 'PUT' && req.url === '/upload-session/123') {
      captured.putBytes = body.length;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'vid_mock_123',
          snippet: { title: captured.uploadInitMeta?.snippet?.title || 'mock' },
          status: { privacyStatus: captured.uploadInitMeta?.status?.privacyStatus || 'private' },
        })
      );
      return;
    }

    if (req.method === 'POST' && req.url.startsWith('/captions?uploadType=multipart')) {
      captured.captionBody = body.toString('utf8');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'cap_mock_123' }));
      return;
    }

    res.writeHead(404);
    res.end('Not Found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    captured,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('regression: runPipeline forwards .booktovideo.env OAuth paths and uploads synced SRT to upload_youtube_private.mjs', async () => {
  const tmpRoot = await makeTempDir('btv-pipe-env-');
  const driveFinal = path.join(tmpRoot, 'drive_final');
  const credsDir = path.join(tmpRoot, 'creds');
  const envFile = path.join(tmpRoot, '.booktovideo.env');
  const mockYt = await startMockYouTubeServer();

  try {
    await seedTempRepo(tmpRoot);
    await fs.mkdir(path.join(tmpRoot, '03_scripts'), { recursive: true });
    await fs.mkdir(path.join(tmpRoot, '06_voice_and_bgm'), { recursive: true });
    await fs.mkdir(path.join(tmpRoot, '07_subtitles'), { recursive: true });
    await fs.mkdir(driveFinal, { recursive: true });
    await fs.mkdir(credsDir, { recursive: true });

    await fs.writeFile(path.join(tmpRoot, '03_scripts', 'sonagi_full_script.md'), '## Scene 1\n**[내레이션]** 테스트 대본\n', 'utf8');
    await fs.writeFile(path.join(tmpRoot, '06_voice_and_bgm', 'sonagi_full_gemini_tts.wav'), Buffer.alloc(1024, 1));
    await fs.writeFile(
      path.join(tmpRoot, '07_subtitles', 'subtitles_sonagi_pilot.srt'),
      '1\n00:00:00,000 --> 00:00:03,000\nUNSYNCED_ORIGINAL_LINE\n',
      'utf8'
    );

    const secretPath = path.join(credsDir, 'youtube_client_secret.json');
    const tokenPath = path.join(credsDir, 'youtube_token.json');
    await fs.writeFile(
      secretPath,
      JSON.stringify({ installed: { client_id: 'cid', client_secret: 'csec', token_uri: `${mockYt.baseUrl}/token` } }),
      'utf8'
    );
    await fs.writeFile(
      tokenPath,
      JSON.stringify({
        access_token: 'valid_mock_token',
        refresh_token: 'mock_refresh',
        expiry_date: Date.now() + 3600_000,
      }),
      'utf8'
    );

    await fs.writeFile(
      envFile,
      [
        `BOOKTOVIDEO_FINAL_DIR=${driveFinal}`,
        `YOUTUBE_CLIENT_SECRET_PATH=${secretPath}`,
        `YOUTUBE_TOKEN_PATH=${tokenPath}`,
        `YOUTUBE_UPLOAD_BASE=${mockYt.baseUrl}`,
      ].join('\n'),
      'utf8'
    );

    const syncedSrtPath = path.join(tmpRoot, '07_subtitles', 'subtitles_sonagi_pilot.synced.srt');
    const report = await runPipeline('sonagi', {
      rootDir: tmpRoot,
      envOptions: { envFile, env: {} },
      renderVideo: async ({ outPath }) => {
        await fs.mkdir(path.dirname(outPath), { recursive: true });
        const mp4Buf = Buffer.alloc(150_000, 0x42);
        await fs.writeFile(outPath, mp4Buf);
        await fs.writeFile(
          syncedSrtPath,
          '1\n00:00:00,000 --> 00:00:02,000\nSYNCED_PIPELINE_LINE\n',
          'utf8'
        );
        return {
          outPath,
          sizeBytes: mp4Buf.length,
          durationSec: 12.5,
          width: 1280,
          height: 720,
          imagesUsed: 3,
          sceneDurations: [4.2, 4.2, 4.1],
          srtSync: {
            outPath: syncedSrtPath,
            audioDurationSec: 11.0,
            syncedEndSec: 10.8,
            cueCount: 1,
            mode: 'rescaled',
            adjusted: true,
          },
        };
      },
    });

    assert.equal(report.stages.upload.ok, true);
    assert.equal(report.stages.upload.dryRun, false);
    assert.equal(report.stages.upload.mode, 'private');
    assert.equal(report.stages.upload.srtPath, syncedSrtPath);
    assert.equal(mockYt.captured.putBytes, 150_000);
    assert.match(mockYt.captured.captionBody, /SYNCED_PIPELINE_LINE/);
    assert.doesNotMatch(mockYt.captured.captionBody, /UNSYNCED_ORIGINAL_LINE/);

    const savedReport = JSON.parse(
      await fs.readFile(path.join(driveFinal, 'sonagi_pipeline_report.json'), 'utf8')
    );
    assert.equal(savedReport.stages.upload.mode, 'private');
  } finally {
    await mockYt.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('regression: web/server.mjs forwards .booktovideo.env OAuth vars and prefers .synced.srt over unsynced .srt', async () => {
  const tmpRoot = await makeTempDir('btv-web-env-');
  const driveFinal = path.join(tmpRoot, 'drive_final');
  const credsDir = path.join(tmpRoot, 'creds');
  const envFile = path.join(tmpRoot, '.booktovideo.env');
  const mockYt = await startMockYouTubeServer();

  await seedTempRepo(tmpRoot);
  await fs.mkdir(path.join(tmpRoot, '07_subtitles'), { recursive: true });
  await fs.mkdir(driveFinal, { recursive: true });
  await fs.mkdir(credsDir, { recursive: true });

  await fs.writeFile(path.join(driveFinal, 'sonagi_pilot.mp4'), Buffer.alloc(4096, 0x24));
  await fs.writeFile(
    path.join(tmpRoot, '07_subtitles', 'subtitles_sonagi_pilot.srt'),
    '1\n00:00:00,000 --> 00:00:05,000\nWEB_UNSYNCED_SRT\n',
    'utf8'
  );
  await fs.writeFile(
    path.join(tmpRoot, '07_subtitles', 'subtitles_sonagi_pilot.synced.srt'),
    '1\n00:00:00,000 --> 00:00:02,000\nWEB_SYNCED_SRT\n',
    'utf8'
  );

  const secretPath = path.join(credsDir, 'youtube_client_secret.json');
  const tokenPath = path.join(credsDir, 'youtube_token.json');
  await fs.writeFile(
    secretPath,
    JSON.stringify({ installed: { client_id: 'cid', client_secret: 'csec', token_uri: `${mockYt.baseUrl}/token` } }),
    'utf8'
  );
  await fs.writeFile(
    tokenPath,
    JSON.stringify({
      access_token: 'valid_web_token',
      refresh_token: 'mock_refresh',
      expiry_date: Date.now() + 3600_000,
    }),
    'utf8'
  );
  await fs.writeFile(
    envFile,
    [
      `BOOKTOVIDEO_FINAL_DIR=${driveFinal}`,
      `YOUTUBE_CLIENT_SECRET_PATH=${secretPath}`,
      `YOUTUBE_TOKEN_PATH=${tokenPath}`,
      `YOUTUBE_UPLOAD_BASE=${mockYt.baseUrl}`,
    ].join('\n'),
    'utf8'
  );

  const server = createStudioServer({
    rootDir: tmpRoot,
    envOptions: { envFile, env: {} },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const res = await fetch(`${baseUrl}/api/upload-youtube`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book: 'sonagi', privacy: 'private' }),
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(json.mode, 'live_upload');
    assert.match(json.command, /subtitles_sonagi_pilot\.synced\.srt/);

    // Wait for SSE stream to finish and confirm child exitCode === 0
    const streamRes = await fetch(`${baseUrl}/api/stream/${json.jobId}`);
    assert.equal(streamRes.status, 200);
    const sseText = await streamRes.text();
    assert.match(sseText, /"exitCode":0/);

    assert.equal(mockYt.captured.putBytes, 4096);
    assert.match(mockYt.captured.captionBody, /WEB_SYNCED_SRT/);
    assert.doesNotMatch(mockYt.captured.captionBody, /WEB_UNSYNCED_SRT/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await mockYt.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});


