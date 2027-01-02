import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const DRAP_PROFILE = 'drap-vton-standard-v3';
export const DRAP_STANDARD = '2e9ad8a6cafe2d55b6776700caa881bdd339cadccf116a4147a1c35635129913';
export const DRAP_CACHE = 'drap-vton-standard-v3-576x864';

export const productionProfileConfigured = () => process.env.DRAPIXAI_PRODUCTION_AI_PROFILE !== undefined;

function approved() {
  if (process.env.DRAPIXAI_PRODUCTION_AI_PROFILE !== DRAP_PROFILE
    || process.env.DRAPIXAI_DRAP_PACKAGE_SHA256 !== DRAP_STANDARD) return false;
  try {
    const scope = JSON.parse(readFileSync(resolve(__dirname, '../../../../deploy/release/launch-scope.json'), 'utf8'));
    return scope.stage === 'public' && scope.fineTunedPackageSha256?.['tops-standard'] === DRAP_STANDARD;
  } catch { return false; }
}

// Explicit production contract. No stock or offline worker can satisfy it.
export function matchesDrapWorker(report: unknown): boolean {
  if (!report || typeof report !== 'object') return false;
  const r = report as Record<string, unknown>;
  return r.status === 'ready' && r.model_ready === true && r.worker_ready === true
    && r.engine === 'drap_vton' && r.release_profile === DRAP_PROFILE
    && r.package_digest === DRAP_STANDARD && r.public_ready === true && !('expected_stock_profile_sha256' in r)
    && r.gpu_batch_max === 1 && r.adaptive_batching === false && r.output_safety_ready === true
    && r.precision === 'bf16' && r.inference_steps === 30 && r.native_width === 576 && r.native_height === 864
    && r.power_limit_w === 600 && r.thermal_guard_ready === true;
}

export function drapWorkerReady(report: unknown) {
  return approved() && matchesDrapWorker(report);
}

export function drapReceipt(headers: Headers, family: string) {
  if (!approved() || family !== 'upper' || headers.has('x-drapixai-stock-profile-sha256')) return null;
  const expected: Record<string, string> = {
    'x-drapixai-engine': 'drap_vton', 'x-drapixai-quality-mode': 'standard',
    'x-drapixai-model-category': 'tops', 'x-drapixai-model-adapter': 'none',
    'x-drapixai-model-revision': DRAP_PROFILE, 'x-drapixai-package-digest': DRAP_STANDARD,
    'x-drapixai-native-width': '576', 'x-drapixai-native-height': '864',
  };
  if (!Object.entries(expected).every(([key, value]) => headers.get(key) === value)) return null;
  const render = headers.get('x-drapixai-render-profile-sha256');
  if (!render || !/^[a-f0-9]{64}$/.test(render)) return null;
  return { ...expected, 'x-drapixai-render-profile-sha256': render };
}
