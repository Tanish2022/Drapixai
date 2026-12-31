import { bounded, cells, check, checkCommit, checkProfile, checkQuality, checkSafety,
  digest, families, limitMs, modes, packages, profile, sha, p95 } from './core.mjs';
import { loadPairs, readPair } from './matrix.mjs';

// Consume paired measurements only after blind review. No release-scope mutation or mode fallback.
export async function runParity({root,commit,adapter,scope}) {
  checkCommit(commit);
  const pins = scope.fineTunedPackageSha256;
  check(pins && Object.keys(pins).length===cells.length && cells.every(k=>pins[k]===null ||
    pins[k]===packages[k.endsWith('-hd')?'hd':'standard']), 'SCOPE');
  const enabled = cells.filter(k=>pins[k]!==null);
  check(enabled.length>0, 'NO_ENABLED_CELL');
  const {pairs,manifestSha256} = loadPairs(root);
  check(adapter.approvedManifestSha256 === manifestSha256 && adapter.blindReviewComplete===true, 'MATRIX_PENDING');
  const {maxDeltaMs} = adapter;
  check(Number.isFinite(maxDeltaMs) && maxDeltaMs>=0 && maxDeltaMs<limitMs, 'DELTA_LIMIT');
  const results = [];
  const ids = new Set();
  for (const family of families) for (const mode of modes) {
    const cell = family + '-' + mode;
    if(!enabled.includes(cell)) continue;
    const samples = [];
    for(const row of pairs.filter(r=>r.family===family)) {
      const expected = profile(family,mode,parseInt(row.case_hash.slice(0,8),16));
      const calls = {};
      for(const path of samples.length%2 ? ['sdk','direct'] : ['direct','sdk']) {
        const data = readPair(root,row);
        const start = performance.now();
        const result = await bounded(signal => adapter[path]({...data,signal,profile:expected,
          caseHash:row.case_hash,photoType:row.photo_type}));
        const elapsed = performance.now()-start;
        checkProfile(result,expected);
        checkSafety(result);
        checkQuality(result);
        check(result.path===path && result.cacheHit===false && result.personSha256===row.person_sha256 &&
          result.garmentSha256===row.garment_sha256 && result.photoType===row.photo_type &&
          digest(result.requestId) && !ids.has(result.requestId), 'PARITY_INPUT');
        ids.add(result.requestId);
        check(Number.isFinite(result.wallMs) && result.wallMs>0 &&
          result.wallMs<=limitMs && elapsed<=limitMs, 'LATENCY');
        const {width,height,rgb,bytes} = result;
        const [w,h] = expected.canvas.split('x').map(Number);
        check(Number.isSafeInteger(width) && width>0 && width<=w && Number.isSafeInteger(height)
          && height>0 && height<=h && Buffer.isBuffer(rgb) && rgb.length===width*height*3 &&
          Buffer.isBuffer(bytes) && bytes.length>0, 'PIXELS');
        // Hash immediately, before a second call can reuse or mutate the first buffer.
        calls[path] = {id:result.requestId,ms:result.wallMs,width,height,
          pixels:sha(rgb),result:sha(bytes)};
      }
      const {direct,sdk} = calls;
      check(sdk.id!==direct.id && sdk.width===direct.width && sdk.height===direct.height &&
        sdk.pixels===direct.pixels && sdk.result===direct.result, 'PARITY_OUTPUT');
      const deltaMs = Math.abs(sdk.ms-direct.ms);
      check(deltaMs <= maxDeltaMs, 'PARITY_LATENCY');
      samples.push({caseHash:row.case_hash,direct,sdk,deltaMs});
    }
    results.push({cell,packageSha256:pins[cell],samples,sdkP95:p95(samples.map(s=>s.sdk.ms)),
      directP95:p95(samples.map(s=>s.direct.ms)),deltaP95:p95(samples.map(s=>s.deltaMs))});
  }
  return {releaseCommit:commit,manifestSha256,maxDeltaMs,results};
}
