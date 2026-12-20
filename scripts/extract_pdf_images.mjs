import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const INPUT_DIR = path.join(ROOT, '01_raw_photos');

async function extractJpegsFromPdf(pdfPath, outDir) {
  const buf = await fs.readFile(pdfPath);
  await fs.mkdir(outDir, { recursive: true });

  const latin = buf.toString('latin1');
  const streamRegex = /stream\r?\n/g;
  let match;
  let count = 0;

  while ((match = streamRegex.exec(latin)) !== null) {
    const start = match.index + match[0].length;
    // Check JPEG SOI marker (FF D8 FF)
    if (buf[start] === 0xff && buf[start + 1] === 0xd8 && buf[start + 2] === 0xff) {
      const endMarker = latin.indexOf('endstream', start);
      if (endMarker === -1) break;

      let end = endMarker;
      // Trim trailing CRLF / LF before endstream
      while (end > start && (buf[end - 1] === 0x0a || buf[end - 1] === 0x0d)) {
        end--;
      }

      const jpg = buf.subarray(start, end);
      count++;
      const outName = `page_${String(count).padStart(3, '0')}.jpg`;
      await fs.writeFile(path.join(outDir, outName), jpg);
      streamRegex.lastIndex = endMarker + 9;
    }
  }

  return count;
}

async function main() {
  const targetArg = process.argv[2];
  let pdfPath = targetArg ? path.resolve(targetArg) : null;

  if (!pdfPath) {
    const entries = await fs.readdir(INPUT_DIR);
    const pdfs = entries.filter((f) => f.toLowerCase().endsWith('.pdf')).sort();
    if (pdfs.length === 0) {
      console.error('01_raw_photos 폴더에 PDF 파일이 없습니다.');
      process.exit(1);
    }
    pdfPath = path.join(INPUT_DIR, pdfs[pdfs.length - 1]);
  }

  const baseName = path.parse(pdfPath).name;
  const outDir = path.join(INPUT_DIR, `${baseName}_pages`);
  console.log(`PDF 이미지 추출 중: ${pdfPath}`);
  const count = await extractJpegsFromPdf(pdfPath, outDir);
  console.log(`완료! 총 ${count}장의 페이지를 추출했습니다 -> ${outDir}`);
}

main().catch((err) => {
  console.error('오류:', err.message);
  process.exit(1);
});
