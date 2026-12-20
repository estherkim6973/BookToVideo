export function formatSrtTime(totalSec) {
  const clamped = Math.max(0, Number(totalSec) || 0);
  const totalMs = Math.round(clamped * 1000);
  const ms = totalMs % 1000;
  const totalS = Math.floor(totalMs / 1000);
  const s = totalS % 60;
  const totalM = Math.floor(totalS / 60);
  const m = totalM % 60;
  const h = Math.floor(totalM / 60);
  return (
    `${String(h).padStart(2, '0')}:` +
    `${String(m).padStart(2, '0')}:` +
    `${String(s).padStart(2, '0')},` +
    `${String(ms).padStart(3, '0')}`
  );
}

export function parseSrtTimestamp(ts) {
  const m = String(ts).trim().match(/^(\d{2}):(\d{2}):(\d{2}),(\d{3})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const s = Number(m[3]);
  const ms = Number(m[4]);
  if (min >= 60 || s >= 60) return null;
  return h * 3600 + min * 60 + s + ms / 1000;
}

export function validateSrt(content) {
  const normalized = String(content || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  const errors = [];
  if (!normalized) {
    return { ok: false, count: 0, errors: ['SRT content is empty'] };
  }

  const blocks = normalized.split(/\n{2,}/);
  let prevEnd = -1;

  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i].split('\n').map((l) => l.trimEnd());
    const expectedIndex = i + 1;

    if (lines.length < 3) {
      errors.push(`Block ${expectedIndex}: expected at least 3 lines, got ${lines.length}`);
      continue;
    }

    const idxVal = Number(lines[0].trim());
    if (!Number.isInteger(idxVal) || idxVal !== expectedIndex) {
      errors.push(`Block ${expectedIndex}: bad index "${lines[0].trim()}" (expected ${expectedIndex})`);
    }

    const tsParts = lines[1].split('-->');
    if (tsParts.length !== 2) {
      errors.push(`Block ${expectedIndex}: malformed timestamp line "${lines[1]}"`);
      continue;
    }

    const start = parseSrtTimestamp(tsParts[0]);
    const end = parseSrtTimestamp(tsParts[1]);
    if (start === null || end === null) {
      errors.push(`Block ${expectedIndex}: invalid timestamp format "${lines[1]}"`);
      continue;
    }

    if (start >= end) {
      errors.push(`Block ${expectedIndex}: start (${start.toFixed(3)}) must be < end (${end.toFixed(3)})`);
    }

    if (prevEnd >= 0 && start < prevEnd - 0.001) {
      errors.push(`Block ${expectedIndex}: overlaps previous block (${start.toFixed(3)} < ${prevEnd.toFixed(3)})`);
    }

    const textBody = lines.slice(2).join('\n').trim();
    if (!textBody) {
      errors.push(`Block ${expectedIndex}: empty subtitle text`);
    }

    prevEnd = end;
  }

  return { ok: errors.length === 0, count: blocks.length, errors };
}

export function buildProportionalSrt(sentences, totalDurationSec, { startOffset = 0.4, endMargin = 0.8 } = {}) {
  const clean = sentences.map((s) => String(s).trim()).filter(Boolean);
  if (clean.length === 0) {
    throw new Error('buildProportionalSrt: sentences array is empty');
  }

  const usableDur = Math.max(clean.length * 0.5, totalDurationSec - startOffset - endMargin);
  const weights = clean.map((s) => Math.max(4, s.replace(/\s+/g, '').length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  const blocks = [];
  let cursor = startOffset;

  for (let i = 0; i < clean.length; i++) {
    const share = (weights[i] / totalWeight) * usableDur;
    const isLast = i === clean.length - 1;
    const gap = isLast ? 0 : Math.min(0.08, share * 0.05);
    const start = cursor;
    const end = isLast ? startOffset + usableDur : Math.max(start + 0.3, cursor + share - gap);
    cursor = isLast ? end : end + gap;

    blocks.push(`${i + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${clean[i]}`);
  }

  return blocks.join('\n\n') + '\n';
}

export function buildClipSyncedSrt(clipEntries) {
  if (!Array.isArray(clipEntries) || clipEntries.length === 0) {
    throw new Error('buildClipSyncedSrt: clipEntries array is empty');
  }

  const blocks = [];
  let cursor = 0;
  let idx = 1;

  for (const entry of clipEntries) {
    const dur = Math.max(0.2, Number(entry.durationSec) || 0);
    const pause = Math.max(0, entry.pauseAfterSec !== undefined ? Number(entry.pauseAfterSec) : 0.45);
    const text = String(entry.text || '').trim();
    if (text) {
      const start = cursor;
      const end = cursor + dur;
      blocks.push(`${idx}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${text}`);
      idx++;
    }
    cursor += dur + pause;
  }

  return blocks.join('\n\n') + '\n';
}
