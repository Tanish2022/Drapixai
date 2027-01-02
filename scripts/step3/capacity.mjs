import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateRollout } from '../lib/rollout-evidence.mjs';
import { bounded, check, checkCommit, checkProfile, checkSafety, checkQuality, clock, digest,
  families, guardOutput, iso, jsonLine, limitMs, modes, profile, sha, writeNew } from './core.mjs';

const interval = 600000;
export const soakMs = 48 * 3600000;
export const storesFor = i => [0,1,2,i%3];
function validateStores(adapter) {
  const stores = adapter.stores;
  check(Array.isArray(stores) && stores.length === 3 && stores.every(digest) &&
    new Set(stores).size === 3, 'STORES');
  return [...stores];
}

function telemetry(t) {
  const { usedMiB, totalMiB, temperatureC, powerLimitW, offsetMs } = t;
  // Match offline_worker.py for both interval peaks and warmed samples.
  check(Number.isFinite(temperatureC) && temperatureC > 0, 'TEMPERATURE');
  check(temperatureC < 90, 'THERMAL_HARD_STOP');
  check(temperatureC < 88, 'TEMPERATURE');
  check(powerLimitW === 600, 'POWER_LIMIT');
  check(Number.isFinite(offsetMs) && Math.abs(offsetMs) < 1, 'CLOCK_OFFSET');
  check(Number.isFinite(totalMiB) && Number.isFinite(usedMiB) && usedMiB > 0 &&
    usedMiB <= totalMiB * 0.8, 'VRAM_HEADROOM');
  return { usedMiB, totalMiB, temperatureC, powerLimitW, offsetMs };
}

function start(commit, adapter, out, time, file) {
  checkCommit(commit);
  const stores = validateStores(adapter);
  const nonce = randomUUID();
  const ids = new Set();
  const requests = [];
  const log = join(out,file);
  writeNew(log,jsonLine({releaseCommit:commit,stores,nonce}));
  let baseline, previous, completed = 0, total = 0, peakMiB = 0, peakC = 0, maxOffsetMs = 0;
  const record = data => appendFileSync(log, jsonLine(data));
  function observe(raw) {
    const sample = telemetry(raw);
    baseline ??= sample;
    check(sample.totalMiB === baseline.totalMiB, 'DEVICE_CHANGE');
    peakMiB = Math.max(peakMiB,sample.usedMiB);
    peakC = Math.max(peakC,sample.temperatureC);
    maxOffsetMs = Math.max(maxOffsetMs,Math.abs(sample.offsetMs));
    return sample;
  }
  async function measure() {
    const sample = observe(await bounded(signal => adapter.sample(signal), 3000));
    record({at:iso(time.now()),sample});
    return sample;
  }
  async function submit(batch, slot, tenant) {
    const index = batch*4+slot;
    const store = stores[tenant];
    const id = sha(nonce + '/' + index);
    const expected = profile(families[Math.floor(index/2)%3],modes[index%2],index);
    const start = time.now();
    const r = await bounded(signal => adapter.request({id, store, profile:expected, signal}));
    const end = time.now();
    check(end > start && end-start <= limitMs, 'LATENCY');
    checkProfile(r,expected);
    check(r.id === id && r.store === store && typeof r.completed === 'boolean'
      && r.transientOnly === true && r.safe === true, 'ISOLATION_OR_SAFETY');
    const peak = observe(r.peak);
    let resultId;
    if (r.completed) {
      checkSafety(r);
      checkQuality(r);
      check(digest(r.resultId) && !ids.has(r.resultId), 'RESULT_ID');
      ids.add(r.resultId);
      resultId = r.resultId;
    } else {
      check(r.shown === false && r.resultId == null, 'FAILED_DELIVERY');
    }
    return {id,store,completed:r.completed,batch,startedAt:iso(start),finishedAt:iso(end),resultId,peak};
  }
  async function round(batch) {
    const before = time.now();
    check(previous === undefined || (before >= previous && before - previous <= limitMs), 'LOAD_GAP');
    // Four clients submit simultaneously. Each receipt must still identify a batch-one render.
    const settled = await Promise.allSettled(storesFor(batch).map((t,i) => submit(batch,i,t)));
    for (const item of settled) if (item.status === 'rejected') throw item.reason;
    const jobs = settled.map(item => item.value);
    check(Math.max(...jobs.map(j=>Date.parse(j.startedAt))) < Math.min(...jobs.map(j=>Date.parse(j.finishedAt))), 'OVERLAP');
    // Perform attribution probes outside the timed render portion.
    await Promise.all(jobs.filter(j=>j.completed).map(async j=>{
      const access = await bounded(signal => adapter.access({store:j.store, resultId:j.resultId, signal}),3000);
      check(stores.every(store => Object.hasOwn(access,store) &&
        access[store] === (store === j.store ? 'owner' : 'denied')), 'TENANT_ACCESS');
    }));
    appendFileSync(log,jobs.map(jsonLine).join(''));
    total+=jobs.length;
    completed+=jobs.filter(j=>j.completed).length;
    if(file==='load.jsonl') requests.push(...jobs);
    previous = Math.max(...jobs.map(j => Date.parse(j.finishedAt)));
    await measure();
    check(time.now() - previous <= limitMs, 'LOAD_GAP');
  }
  function stats() {
    return {total,completed,errors:total-completed,
      errorRate:total ? (total-completed)/total : 0,peakMiB,peakC,maxOffsetMs};
  }
  async function finish() {
    const end = await measure();
    check(end.usedMiB === baseline.usedMiB, 'VRAM_GROWTH');
    check(total>0 && completed*400 >= total*398, 'RELIABILITY');
    return {...stats(),startMiB:baseline.usedMiB,endMiB:end.usedMiB,logSha256:sha(readFileSync(log))};
  }
  return {measure,round,finish,stats,requests};
}

export async function runBurst({commit,adapter,out,time=clock}) {
  const run = start(commit,adapter,out,time,'load.jsonl');
  await run.measure();
  for(let i=0;i<100;i++) await run.round(i);
  const {logSha256,...stats} = await run.finish();
  return {releaseCommit:commit,requests:run.requests,loadLogSha256:logSha256,stats,
    isolationPassed:true,qualityPassed:true,latencyPassed:true,vramPassed:true,safeConcurrency:1};
}

// Resume the campaign, never stitch two windows together. Every window has its own log.
export async function runSoak({commit,adapter,out,time=clock,resume=false,signal}) {
  checkCommit(commit);
  const journal = join(out,'progress.jsonl');
  guardOutput(out);
  const identity = sha(JSON.stringify([commit,adapter.imageSha256,adapter.approvedManifestSha256,validateStores(adapter)]));
  let window = 1;
  function event(type, data={}) {
    appendFileSync(journal,jsonLine({type,identity,window,at:iso(time.now()),...data}),{flush:true});
  }
  if (resume) {
    const rows = readFileSync(journal,'utf8').trim().split('\n').map(s=>JSON.parse(s));
    const last = rows.at(-1);
    check(rows.every(r=>r.identity===identity) && ['start','checkpoint','stop','restart'].includes(last.type)
      && Number.isSafeInteger(last.window) && last.window > 0, 'RESUME');
    window = last.window;
    if(last.type!=='stop') event('stop',{reason:'interrupted'});
    window++;
  } else {
    check(!existsSync(journal),'USE_RESUME');
    writeNew(journal,'');
  }
  event(resume?'restart':'start');
  let run;
  try {
    const dir = join(out,'window-'+window);
    mkdirSync(dir,{mode:0o700});
    run = start(commit,adapter,dir,time,'soak.jsonl');
    await run.measure();
    const begin = time.now();
    let next = begin+interval;
    let i=0;
    while(time.now()-begin < soakMs) {
      if(signal?.aborted) {
        event('stop',{reason:'operator',...run.stats()});
        return {releaseCommit:commit,window,uninterrupted:false,...run.stats()};
      }
      await run.round(i++);
      if(time.now()>=next) {
        event('checkpoint',{...run.stats(),elapsedMs:time.now()-begin});
        next+=interval;
      }
    }
    const end = time.now();
    check(!signal?.aborted && end-begin>=soakMs,'INTERRUPTED');
    const stats = await run.finish();
    event('complete',stats);
    return {releaseCommit:commit,window,stats,
      soak:{start:iso(begin),end:iso(end),uninterrupted:true,logSha256:stats.logSha256}};
  } catch(error) {
    event('stop',{reason:'fault',...run?.stats()});
    throw error;
  }
}

export function combineCapacity(burst, soak, speed, commit) {
  checkCommit(commit);
  check([burst,soak,speed].every(r=>r.releaseCommit===commit),'MIXED_RELEASE');
  const { requests,loadLogSha256,isolationPassed,qualityPassed,latencyPassed,vramPassed,safeConcurrency } = burst;
  const { websiteLogSha256,pageTimings,slowMobileTimings,standardConnectionVisits,underOneSecond,measuredOnStaging } = speed;
  const combined = { releaseCommit:commit,requests,loadLogSha256,isolationPassed,qualityPassed,latencyPassed,
    vramPassed,safeConcurrency,soak:soak.soak,websiteLogSha256,pageTimings,slowMobileTimings,
    standardConnectionVisits,underOneSecond,measuredOnStaging };
  validateRollout('three-tenant-gpu', Buffer.from(JSON.stringify(combined)),commit);
  return combined;
}
