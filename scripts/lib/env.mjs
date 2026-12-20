import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..', '..');

let loaded = false;

export async function loadEnv({ force = false } = {}) {
  if (loaded && !force) return process.env;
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
        if (!(key in process.env)) {
          process.env[key] = val;
        }
      }
      loaded = true;
      break;
    } catch {
      // Try next candidate
    }
  }
  return process.env;
}

export async function requireEnv(key) {
  await loadEnv();
  const val = process.env[key];
  if (!val || val === 'your_api_key_here') {
    throw new Error(
      `필수 환경 변수 ${key}가 설정되지 않았습니다. C:\\Users\\<user>\\.booktovideo.env 파일을 확인해 주세요.`
    );
  }
  return val;
}
