import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const families = ['tops', 'bottoms', 'one-piece'];
export function garmentType(family) {
  check(families.includes(family),'GARMENT_FAMILY');
  return {tops:'upper',bottoms:'lower','one-piece':'one-piece'}[family];
}
export const modes = ['standard', 'hd'];
export const cells = families.flatMap(f => modes.map(m => f + '-' + m));
export const packages = Object.freeze({
  standard: '2e9ad8a6cafe2d55b6776700caa881bdd339cadccf116a4147a1c35635129913',
  hd: '34861d627e3eca8b869e3e02c6f7ebd53a52e25c9d06a6393832a1e0c549909e',
});
export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
export const iso = ms => new Date(ms).toISOString();
export const clock = { now: Date.now, sleep: delay };
export const limitMs = 12000;
export function check(ok, reason) {
  if (!ok) throw new Error('STEP3_' + reason);
}
export function checkCommit(commit) {
  check(typeof commit === 'string' && /^[a-f0-9]{40}$/.test(commit), 'COMMIT');
}
export function profile(family, mode, seed) {
  check(families.includes(family) && modes.includes(mode) && Number.isSafeInteger(seed)
    && seed >= 0 && seed < 2 ** 32, 'PROFILE');
  return Object.freeze({ family, mode, seed, packageSha256: packages[mode], batchSize: 1,
    dtype: 'bf16', steps: mode === 'standard' ? '30' : '28+2',
    canvas: mode === 'standard' ? '576x864' : '864x1296' });
}
export function checkProfile(receipt, expected) {
  check(receipt && Object.entries(expected).every(([key, value]) => receipt[key] === value), 'RECEIPT');
}
export function checkSafety(result) {
  check(result.safe === true && result.croppedCorrectly === true, 'SAFETY');
}
export function checkQuality(result) {
  check(Number.isFinite(result.score) && result.score >= 0.95 && result.score <= 1 &&
    result.candidates === 1 && Array.isArray(result.warnings) && !result.warnings.length, 'QUALITY');
}
export function p95(values) {
  check(values.length > 0, 'EMPTY_SAMPLE');
  return [...values].sort((a, b) => a - b)[Math.ceil(values.length * .95) - 1];
}
export function inside(base, path) {
  const rest = relative(base, path);
  return !isAbsolute(rest) && rest !== '..' && !rest.startsWith('..' + sep);
}
// Read only frozen, regular, single-link files. Never follow an input symlink.
export function readLocal(root, key, max = 1048576) {
  const base = realpathSync(root);
  let path = base;
  for (const component of key.split('/')) {
    check(/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(component), 'PATH');
    path = join(path, component);
    check(!lstatSync(path).isSymbolicLink(), 'LINK');
  }
  const s = lstatSync(path);
  check(inside(base, realpathSync(path)) && s.isFile() && s.nlink === 1 &&
    s.size > 0 && s.size <= max, 'FILE');
  const data = readFileSync(path);
  check(data.length === s.size, 'CHANGED_INPUT');
  return data;
}
// Input templates deliberately use a restricted CSV dialect without quoted fields.
export function table(bytes, header, count) {
  const [title, ...rows] = bytes.toString('utf8').replace(/^\uFEFF/, '').replace(/\r?\n$/, '').split(/\r?\n/);
  const keys = header.split(',');
  check(title === header && rows.length === count, 'CSV_SHAPE');
  return rows.map(line => {
    const parts = line.split(',');
    check(parts.length === keys.length && parts.every(v => v.trim() === v &&
      !/[^\x20-\x7e]|"|^[=+@-]/.test(v)), 'CSV_FIELDS');
    return Object.fromEntries(keys.map((k,i) => [k, parts[i]]));
  });
}
export const jsonLine = data => JSON.stringify(data) + '\n';
export function guardOutput(dir) {
  check(!realpathSync(dir).split(/[\\/]/).some(v=>v.toLowerCase()==='launch-evidence'),'EVIDENCE_PATH');
}
export const writeNew = (path, data) => {
  guardOutput(dirname(path));
  writeFileSync(path, data, { mode: 0o600, flag: 'wx' });
};

// The host owns credentials, image lifetime and cancellation. Do not retry a timed-out operation.
export async function bounded(fn, ms = limitMs) {
  const controller = new AbortController();
  let timer;
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error('STEP3_TIMEOUT')); }, ms);
    });
    return await Promise.race([fn(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
