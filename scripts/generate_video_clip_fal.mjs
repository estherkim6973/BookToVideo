import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CLIPS_DIR = path.join(ROOT, '04_assets', 'clips', 'sonagi');

const SONAGI_SCENES = [
  {
    id: '01_meeting',
    image: path.join(ROOT, '04_assets', 'images', 'style01_watercolor_sonagi.jpg'),
    prompt: 'Gentle watercolor storybook animation. Keep the background calm and steady; clear stream water softly ripples, reeds and wild violet flowers sway lightly in the autumn breeze, the shy boy blinks gently and the girl subtly turns her head with a soft smile. Slow subtle natural motion, no camera zoom.',
  },
  {
    id: '02_pebble',
    image: path.join(ROOT, '04_assets', 'images', 'scene02_pebble_sonagi.jpg'),
    prompt: 'Gentle watercolor storybook animation. Stream water shimmers softly, reeds sway slowly in the wind, the girl playfully smiles and tosses a tiny pebble into the water while the boy subtly reacts holding pebbles. Calm natural motion, no camera zoom.',
  },
  {
    id: '03_flowers',
    image: path.join(ROOT, '04_assets', 'images', 'scene03_flowers_sonagi.jpg'),
    prompt: 'Gentle watercolor storybook animation. Soft sunlight dapples gently through chestnut tree leaves, purple bellflowers and yellow wildflowers sway in a light breeze, the boy and girl slowly walk forward side by side along the autumn path. Natural peaceful motion.',
  },
  {
    id: '04_rain',
    image: path.join(ROOT, '04_assets', 'images', 'scene04_rain_sonagi.jpg'),
    prompt: 'Gentle watercolor storybook animation. Heavy autumn rain streaks steadily fall outside the sorghum stalk shelter, raindrops drip softly from the straw eaves, the boy and girl inside blink and breathe gently while huddling warmly. Background rain moves smoothly, calm static framing.',
  },
  {
    id: '05_ending',
    image: path.join(ROOT, '04_assets', 'images', 'scene05_ending_sonagi.jpg'),
    prompt: 'Gentle watercolor storybook animation. Calm stream reflects glowing amber and lavender sunset clouds slowly drifting, raindrops sparkle and drip lightly off purple bellflowers swaying in a gentle evening breeze. Poetic peaceful quiet ending, no camera zoom.',
  },
];

async function loadEnv() {
  const candidates = [
    path.join(process.env.USERPROFILE || 'C:\\Users\\minji', '.booktovideo.env'),
    path.join(ROOT, '.env'),
  ];
  for (const p of candidates) {
    try {
      const raw = await fs.readFile(p, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        const t = line.trim();
        if (!t || t.startsWith('#')) continue;
        const eq = t.indexOf('=');
        if (eq === -1) continue;
        const k = t.slice(0, eq).trim();
        const v = t.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        if (!(k in process.env)) process.env[k] = v;
      }
      return;
    } catch {}
  }
}

async function generateFalClip({ apiKey, model, scene, durationSec }) {
  const bytes = await fs.readFile(scene.image);
  const dataUri = `data:image/jpeg;base64,${bytes.toString('base64')}`;

  const res = await fetch(`https://fal.run/${model}`, {
    method: 'POST',
    headers: {
      Authorization: `Key ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      prompt: scene.prompt,
      image_url: dataUri,
      duration: String(durationSec),
    }),
  });

  if (!res.ok) {
    throw new Error(`fal.ai 오류 (${res.status}): ${await res.text()}`);
  }

  const json = await res.json();
  const videoUrl = json.video?.url;
  if (!videoUrl) throw new Error('응답에 video.url이 없습니다.');

  const vRes = await fetch(videoUrl);
  if (!vRes.ok) throw new Error(`영상 다운로드 실패 (${vRes.status})`);
  const outPath = path.join(CLIPS_DIR, `${scene.id}.mp4`);
  await fs.mkdir(CLIPS_DIR, { recursive: true });
  await fs.writeFile(outPath, Buffer.from(await vRes.arrayBuffer()));
  console.log(`[I2V] 저장 완료: ${outPath}`);
  return outPath;
}

async function main() {
  await loadEnv();
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const sceneArg = args.find((a) => !a.startsWith('--')) || '01_meeting';
  const model = process.env.FAL_I2V_MODEL || 'fal-ai/kling-video/v2.1/standard/image-to-video';
  const durationSec = 5;
  const apiKey = process.env.FAL_KEY;

  const targets = sceneArg === 'all' ? SONAGI_SCENES : SONAGI_SCENES.filter((s) => s.id === sceneArg);
  if (targets.length === 0) {
    console.error(`장면을 찾을 수 없습니다: ${sceneArg} (가능: ${SONAGI_SCENES.map((s) => s.id).join(', ')}, all)`);
    process.exit(1);
  }

  if (dryRun || !apiKey) {
    console.log('=== DRY RUN: fal.ai Image-to-Video Preview ===');
    console.log(`Model:    ${model}`);
    console.log(`Duration: ${durationSec}s per clip`);
    console.log(`FAL_KEY:  ${apiKey ? 'configured' : 'missing (C:\\Users\\minji\\.booktovideo.env 에 FAL_KEY=... 추가 필요)'}`);
    console.log(`Output:   ${CLIPS_DIR}`);
    for (const s of targets) {
      console.log(`\n- [${s.id}] ${s.image}`);
      console.log(`  Prompt: ${s.prompt}`);
    }
    console.log('\nDry run complete. No network calls were made.');
    return;
  }

  for (const s of targets) {
    console.log(`[I2V] 생성 중: ${s.id} (${model}, ${durationSec}s)...`);
    await generateFalClip({ apiKey, model, scene: s, durationSec });
  }
}

main().catch((err) => {
  console.error('[I2V] 오류:', err.message);
  process.exit(1);
});
