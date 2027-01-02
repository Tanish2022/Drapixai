import assert from 'assert';
import { getTryOnConfidenceBadge, shouldAutoRejectTryOn, TryOnQualityInput } from '../lib/tryon-quality';
import { acceptPublicDemoOutput } from '../lib/public-demo-result';
import { DRAP_PROFILE, DRAP_STANDARD, matchesDrapWorker } from '../lib/production-ai';
import { servingWorkerReady, stockFashnReceipt, stockSkuApproved, stockWorkerReady, stockPreparationKey, STOCK_UPPER_PROFILE } from '../lib/stock-fashn-receipt';

const expectedProfile = STOCK_UPPER_PROFILE;
const stockHeaders = {
  'x-drapixai-model-revision': '7720683168567eb5a2a4c67f15116c6e29c83ded',
  'x-drapixai-model-category': 'tops',
  'x-drapixai-model-adapter': 'none',
  'x-drapixai-stock-profile-sha256': expectedProfile,
};
const workerReceipt = new Headers({ ...stockHeaders, 'x-drapixai-engine': 'fashn_vton_1_5',
  'x-drapixai-quality-mode': 'standard', 'x-internal-test-header': 'private' });
assert.deepEqual(stockFashnReceipt(workerReceipt), stockHeaders);
assert.equal(stockFashnReceipt(workerReceipt, 'lower'), null);
const lowerReceipt = new Headers(workerReceipt);
lowerReceipt.set('x-drapixai-model-category', 'bottoms');
lowerReceipt.delete('x-drapixai-stock-profile-sha256');
assert.ok(stockFashnReceipt(lowerReceipt, 'lower'));
assert.equal(stockFashnReceipt(lowerReceipt), null);
const falseHd = new Headers(workerReceipt);
falseHd.set('x-drapixai-quality-mode', 'hd');
assert.equal(stockFashnReceipt(falseHd), null, 'Stock images cannot satisfy HD requests');
for (const name of [...Object.keys(stockHeaders), 'x-drapixai-engine', 'x-drapixai-quality-mode']) {
  const received = new Headers(workerReceipt);
  received.delete(name);
  assert.equal(stockFashnReceipt(received), null, 'Missing stock evidence: ' + name);
  received.set(name, 'unexpected');
  assert.equal(stockFashnReceipt(received), null, 'Wrong stock evidence: ' + name);
}
const stockVersion = 'fashn-v15-stock-upper-v1-1024x1365';
const readyStock = { status: 'ready', cacheKey: stockVersion + ':fixture' };
assert.ok(stockSkuApproved(readyStock));
for (const garment of [
  { ...readyStock, status: 'pending' }, { ...readyStock, status: 'rejected' },
  { ...readyStock, garmentType: 'dress' }, { ...readyStock, garmentType: 'lower' },
  { ...readyStock, cacheKey: 'old-upper:fixture' }, { ...readyStock, cacheKey: null },
]) assert.equal(stockSkuApproved(garment), false);

const clothHash = 'a'.repeat(64);
const ownPreparation = `${stockVersion}:1:shirt:standard:${clothHash}`;
assert.ok(stockPreparationKey(ownPreparation, 'upper', 1, 'shirt', clothHash));
for (const key of [ownPreparation.replace(':1:', ':2:'), ownPreparation.replace(':shirt:', ':blouse:'), ownPreparation + '0', ownPreparation.replace(':standard:', ':standard:extra:')]) {
  assert.equal(stockPreparationKey(key, 'upper', 1, 'shirt', clothHash), false);
}
assert.equal(stockPreparationKey(ownPreparation, 'dress', 1, 'shirt', clothHash), false);

const loaded = { status: 'ready', model_ready: true, worker_ready: true, engine: 'fashn_vton', expected_stock_profile_sha256: STOCK_UPPER_PROFILE };
assert.ok(stockWorkerReady(loaded));
assert.ok(servingWorkerReady(loaded));
const drap = {status:'ready', model_ready:true, worker_ready:true, engine:'drap_vton',
  release_profile:DRAP_PROFILE, package_digest:DRAP_STANDARD, public_ready:true, gpu_batch_max:1,
  adaptive_batching:false, output_safety_ready:true, precision:'bf16', inference_steps:30,
  native_width:576, native_height:864, power_limit_w:600, thermal_guard_ready:true};
assert.ok(matchesDrapWorker(drap));
for (const key of Object.keys(drap)) assert(!matchesDrapWorker({...drap, [key]:undefined}), key);
assert(!matchesDrapWorker({...drap, power_limit_w:450}));
assert(!matchesDrapWorker({...drap, package_digest:STOCK_UPPER_PROFILE}));
assert(!servingWorkerReady(drap));
{
  const previous = process.env;
  try {
    process.env = {...previous, DRAPIXAI_PRODUCTION_AI_PROFILE: DRAP_PROFILE, DRAPIXAI_DRAP_PACKAGE_SHA256: DRAP_STANDARD};
    assert(!servingWorkerReady(loaded), 'no stock fallback');
    assert(!servingWorkerReady(drap), 'private scope cannot promote the production worker');
    assert.equal(stockFashnReceipt(workerReceipt), null);
  } finally { process.env = previous; }
}
for (const key of Object.keys(loaded)) {
  assert.equal(stockWorkerReady({ ...loaded, [key]: undefined }), false, 'Readiness lacks ' + key);
}

const valid: TryOnQualityInput = {
  qualityScore: 0.95,
  latencyMs: 9_000,
  warnings: [],
  timingJson: { metrics: { garment_structure: 0.99, garment_texture_similarity: 0.99 } },
};

assert.equal(shouldAutoRejectTryOn(valid), false, '9.5/10 meets the minimum score');
for (const warning of ['PERCEPTUAL_EVALUATION_BLOCKED', 'PERCEPTUAL_EVALUATION_UNAVAILABLE']) {
  const input = { ...valid, qualityScore: 1, warnings: [warning] };
  assert.equal(getTryOnConfidenceBadge(input), 'Not publishable');
  assert.equal(shouldAutoRejectTryOn(input), true);
}
assert.equal(shouldAutoRejectTryOn({ ...valid, qualityScore: 0.949999 }), true);
for (const qualityScore of [undefined, null, Number.NaN, Number.POSITIVE_INFINITY, -1, 1.01]) {
  const input = { ...valid, qualityScore };
  assert.equal(shouldAutoRejectTryOn(input), true, `Invalid score ${qualityScore} must fail closed`);
  assert.equal(getTryOnConfidenceBadge(input), 'Not publishable');
}

const lowerWarnings = [
  'SAFETY_CHECK_BLOCKED', 'LOWER_GARMENT_COLOR_DRIFT', 'LOWER_GARMENT_TEXTURE_DRIFT',
  'UPPER_BODY_CHANGED_RISK', 'LOWER_BODY_POSE_CHANGED_RISK', 'SHOE_CHANGED_RISK',
  'WAISTBAND_MISALIGNED', 'LEFT_LEG_ARTIFACT_RISK', 'RIGHT_LEG_ARTIFACT_RISK',
  'KNEE_ARTIFACT_RISK', 'ANKLE_ARTIFACT_RISK', 'LOWER_GARMENT_COVERAGE_INCOMPLETE',
  'CROTCH_ARTIFACT_RISK', 'LAYERED_OR_RETAINED_GARMENT_RISK', 'REVEALED_LEG_ARTIFACT_RISK',
  ...['JEANS', 'PANTS', 'TROUSERS', 'JOGGERS', 'SHORTS', 'SKIRT', 'LEGGINGS']
    .map((category) => `${category}_HEM_ALIGNMENT_RISK`),
];
for (const warning of lowerWarnings) {
  assert.equal(shouldAutoRejectTryOn({ ...valid, qualityScore: 1, warnings: [warning] }), true, warning);
}
assert.equal(shouldAutoRejectTryOn({
  ...valid, warnings: ['LOWER_BODY_V1_REVIEW_REQUIRED', 'LOWER_BODY_PROFILE:JEANS'],
}), false, 'Internal profile labels alone are not visual failures');
assert.equal(shouldAutoRejectTryOn({ ...valid, latencyMs: 60_000 }), false, 'Latency is a separate review decision');
assert.equal(shouldAutoRejectTryOn({ ...valid, warnings: ['GARMENT_COLOR_DRIFT'] }), true, 'Upper-body failures still reject');
assert.equal(getTryOnConfidenceBadge(valid), 'Excellent', 'Existing clean upper-body behavior is preserved');

async function demoSettlementChecks() {
  const receipt = '00000000-0000-4000-8000-000000000001';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNKkAAAAASUVORK5CYII=', 'base64');
  const output = (bytes = png, token = receipt) => new Response(bytes, { headers: { 'x-drapixai-demo-receipt': token } });
  const settlements: string[] = [];
  const settle = async (token: string) => { settlements.push(token); return new Response(null, { status: 204 }); };
  assert.equal((await acceptPublicDemoOutput({ ...valid, qualityScore: 0.5 }, output(), settle)).state, 'rejected');
  assert.equal((await acceptPublicDemoOutput({ ...valid, warnings: ['GARMENT_COLOR_DRIFT'] }, output(), settle)).state, 'rejected');
  assert.equal((await acceptPublicDemoOutput(valid, output(Buffer.alloc(0)), settle)).state, 'unavailable');
  assert.equal((await acceptPublicDemoOutput(valid, output(png, ''), settle)).state, 'unavailable');
  assert.deepEqual(settlements, []);
  const accepted = await acceptPublicDemoOutput(valid, output(), settle);
  assert.equal(accepted.state, 'accepted');
  assert.deepEqual(settlements, [receipt]);
  assert.equal((await acceptPublicDemoOutput(valid, output(), async () => new Response(null, { status: 429 }))).state, 'limited');
  const attempts: string[] = [];
  const retried = await acceptPublicDemoOutput(valid, output(), async token => {
    attempts.push(token);
    if (attempts.length === 1) throw Error('synthetic lost acknowledgement');
    return new Response(null, { status: 204 });
  });
  assert.equal(retried.state, 'accepted');
  assert.deepEqual(attempts, [receipt, receipt]);
}

demoSettlementChecks().then(() => console.log('Try-on quality and public demo settlement checks passed.'))
  .catch(error => { console.error(error); process.exitCode = 1; });
