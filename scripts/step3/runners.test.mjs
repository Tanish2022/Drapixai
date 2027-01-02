import test from 'node:test';
import './adapters.test.mjs';
import './qualification.test.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { caseHash, loadPairs, pairHeader, reviewHeader, runMatrix, checkHumanReview } from './matrix.mjs';
import { cells, families, packages, sha, table, writeNew } from './core.mjs';
import { runParity } from './parity.mjs';
import { combineCapacity, runBurst, runSoak, soakMs } from './capacity.mjs';
import { browserAdapter, routePlan, runSpeed, speedHeader } from './speed.mjs';

const commit = 'c'.repeat(40);
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),'step3-offline-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return root;
}
test('even injected test runners cannot write to a launch evidence tree',t=>{
  const out=join(fixture(t),'launch-evidence','nested');
  mkdirSync(out,{recursive:true});
  assert.throws(()=>writeNew(join(out,'report.json'),'{}'),/EVIDENCE_PATH/);
  assert.deepEqual(readdirSync(out),[]);
});
const bytes = Buffer.from([3,2,1]);
const good = {score:0.97,warnings:[],candidates:1,safe:true,croppedCorrectly:true};
const scope = { stage:'public', fineTunedPackageSha256:Object.fromEntries(cells.map(c=>
  [c,packages[c.endsWith('-hd')?'hd':'standard']])) };
function inputs(t) {
  const root = fixture(t);
  const rows = [];
  for(let n=0;n<150;n++){
    const group = Math.floor(n/50);
    const family = families[group];
    const id = 'TBO'[group]+String(n%50+1).padStart(3,'0');
    const row = {pair_id:id,family,photo_type:'flat-lay',source_ref:'fixture',rights_ref:id,unseen_ref:id,
      person_consent:true,garment_rights:true,commercial_eval:true,derivative_review:true,unseen:true,
      cleared_by:'fixture',cleared_on:'2020-01-01',valid_through:'perpetual'};
    for (const kind of ['person','garment']) {
      const data = Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.from(kind+id)]);
      row[kind+'_path']='inputs/'+family+'/'+id+'/'+kind+'.png';
      row[kind+'_sha256']=sha(data);
      const path=join(root,row[kind+'_path']);
      mkdirSync(dirname(path),{recursive:true});
      writeFileSync(path,data);
    }
    row.case_hash=caseHash(row);
    for(const kind of ['rights','unseen']){
      mkdirSync(join(root,kind),{recursive:true});
      const proof=JSON.stringify({...row,proof_ref:'fixture'});
      writeFileSync(join(root,kind,id+'.json'),proof);
      row[kind+'_sha256']=sha(proof);
    }
    rows.push(row);
  }
  function save(){
    const text=[pairHeader,...rows.map(r=>pairHeader.split(',').map(k=>r[k]).join(','))].join('\n');
    writeFileSync(join(root,'pairs-150.csv'),text);
    return sha(text);
  }
  return {rows,save,commit,root,out:fixture(t),adapter:{approvedManifestSha256:save()}};
}
test('150 slots must have rights and unseen proof, unaltered input and no excluded provenance',async t=>{
  const f=inputs(t);
  const row=f.rows.at(-1);
  for(const change of [{source_ref:'CURVTON-205K'},{source_ref:'cur_vton_205k'},{unseen:false},
    {rights_ref:''},{commercial_eval:false},{valid_through:'2020-02-01'},{person_consent:false},
    {case_hash:sha('swapped')},{unseen_sha256:sha('fake')},{garment_path:'../asset'}]){
    // Check a malformed row before inference, without repeatedly reading 149 valid cases.
    const first=f.rows[0];
    f.rows[0]={...first,...change};
    f.save();
    assert.throws(()=>loadPairs(f.root),/STEP3_/);
    f.rows[0]=first;
  }
  f.save();
  writeFileSync(join(f.root,row.person_path),bytes);
  await assert.rejects(runMatrix(f),/IMAGE/);
  assert.deepEqual(readdirSync(f.out),[]);
});
test('300 attempts bound to actual bytes, paired IDs, empty human columns and all six approval floors',async t=>{
  const f=inputs(t);
  f.adapter.render=async ({profile})=>({...profile,...good,status:'rendered',bytes});
  const report=await runMatrix(f);
  assert.equal(report.attempts,300);
  const rows=table(readFileSync(join(f.out,'review-300.csv')),reviewHeader,300);
  const attempts=readFileSync(join(f.out,'attempts.jsonl'),'utf8').trim().split('\n').map(s=>JSON.parse(s));
  const reviews={};
  for(const [i,r] of rows.entries()){
    assert.equal(r.case_hash,rows[i^1].case_hash);
    assert.equal(r.result_hash,sha(bytes));
    assert.deepEqual([r.shown,r.reviewer,r.decision,r.notes],['','','','']);
    const key=r.family+'-'+r.mode;
    const panel=reviews[key]??={packageSha256:packages[r.mode],model:'fine-tuned',unseen:true,
      rightsCleared:true,humanReviewer:'unit-test-only',checks:{},outcomes:{}};
    const shown=Object.keys(panel.outcomes).length<45;
    panel.outcomes[r.case_hash]=shown?'approved':'withheld';
    panel.checks[r.case_hash]={garment:true,wearer:true,background:true,shown,resultSha256:r.result_hash};
  }
  const data={releaseCommit:commit,reviews};
  checkHumanReview(attempts,data,commit,scope);
  const id=attempts[0].case_hash;
  const panel=reviews['tops-standard'];
  panel.outcomes[id]='unsafe';
  assert.throws(()=>checkHumanReview(attempts,data,commit,scope),/UNSAFE/);
  panel.outcomes[id]='withheld';
  panel.checks[id].shown=false;
  assert.throws(()=>checkHumanReview(attempts,data,commit,scope),/BELOW_45/);
  const closed=structuredClone(scope);
  closed.fineTunedPackageSha256['tops-standard']=null;
  delete reviews['tops-standard'];
  assert.throws(()=>checkHumanReview(attempts,{...data,excludedReviews:{'tops-standard':panel}},commit,closed),/CELL_THRESHOLD/);
});
test('matrix stops on unsafe render and cannot silently accept a substituted package',async t=>{
  const f=inputs(t);
  for(const changes of [{safe:false},{packageSha256:sha('wrong')},{batchSize:3},{dtype:'fp16'}]){
    f.out=fixture(t);
    f.adapter.render=async({profile})=>({...profile,...good,status:'rendered',bytes,...changes});
    await assert.rejects(runMatrix(f),/SAFETY|RECEIPT/);
    assert.deepEqual(readdirSync(f.out),['attempts.jsonl']);
    assert.equal(JSON.parse(readFileSync(join(f.out,'attempts.jsonl'),'utf8')).status,'aborted');
  }
});
test('withheld results and explicit technical failures remain in the denominator',async t=>{
  const f=inputs(t);
  let i=0;
  f.adapter.render=async({profile})=>({...profile,safe:true,shown:false,
    status:i++%2===0?'withheld':'technical-failure'});
  const {attempts}=await runMatrix(f);
  assert.equal(attempts,300);
  const rows=table(readFileSync(join(f.out,'review-300.csv')),reviewHeader,300);
  assert.ok(rows.every(row=>row.result_hash===''&&row.decision===''));
});
test('paired SDK/direct execution compares 50 cases per enabled cell and rejects drift',async t=>{
  const f=inputs(t);
  const calls=[];
  const measurement=path=>async({profile,person,garment,photoType,caseHash})=>{
    calls.push(path);
    return {...good,...profile,path,cacheHit:false,requestId:sha(path+caseHash+profile.mode),
      personSha256:sha(person),garmentSha256:sha(garment),photoType,wallMs:100,
      rgb:bytes,width:1,height:1,bytes};
  };
  Object.assign(f.adapter,{maxDeltaMs:5,blindReviewComplete:true,direct:measurement('direct'),sdk:measurement('sdk')});
  const r=await runParity({...f,scope});
  assert.equal(r.results.length,6);
  assert.ok(r.results.every(g=>g.samples.length===50));
  assert.deepEqual(calls.slice(0,4),['direct','sdk','sdk','direct']);
  for(const changes of [{wallMs:106},{bytes:Buffer.from([0])},{rgb:Buffer.from([3,2,0])},{cacheHit:true},
    {personSha256:sha('other')},{safe:false}]){
    f.adapter.sdk=async a=>({...await measurement('sdk')(a),...changes});
    await assert.rejects(runParity({...f,scope}),/PARITY_|SAFETY/);
  }
  const closed={fineTunedPackageSha256:Object.fromEntries(cells.map(k=>[k,null]))};
  await assert.rejects(runParity({...f,scope:closed}),/NO_ENABLED/);
});

function load(t,patch={}) {
  let now=Date.UTC(2020,0,1);
  const time={now:()=>now,sleep:async ms=>{now+=ms;}};
  const stores=['alpha','beta','gamma'].map(sha);
  const metric={temperatureC:72,powerLimitW:600,totalMiB:96000,usedMiB:6000,offsetMs:0.3,...patch.metric};
  let i=0;
  const adapter={stores,sample:async()=>metric,access:async({store})=>
    Object.fromEntries(stores.map(k=>[k,k===store?'owner':'denied'])),
    request:async({store,id,profile})=>{
      const n=i++;
      if(n%4===3)now+=patch.duration??12000;
      const ok=n>=(patch.failures??0);
      return {id,store,...profile,...good,completed:ok,resultId:ok?sha(id):null,shown:ok,
        peak:metric,transientOnly:true,...patch.receipt};
    }};
  return {commit,adapter,out:fixture(t),time};
}
test('398 of 400 passes with 100 four-client bursts and one image per GPU call',async t=>{
  const f=load(t,{failures:2});
  const result=await runBurst(f);
  assert.equal(result.stats.completed,398);
  assert.deepEqual(f.adapter.stores.map(k=>result.requests.filter(r=>r.store===k).length),[134,133,133]);
  assert.equal(result.safeConcurrency,1);
  await assert.rejects(runBurst(load(t,{failures:3})),/RELIABILITY/);
});
test('batching, unsafe delivery, warnings, tenant routing, telemetry and timing fail closed',async t=>{
  for(const receipt of [{batchSize:4},{safe:false},{score:.949},{warnings:['warning']},{store:sha('other')},
    {transientOnly:false},{resultId:sha('reused')},
    {peak:{temperatureC:71,powerLimitW:600,offsetMs:1}},
    {peak:{temperatureC:71,powerLimitW:600,offsetMs:0,usedMiB:81,totalMiB:100}}]){
    await assert.rejects(runBurst(load(t,{receipt})),/STEP3_/);
  }
  await assert.rejects(runBurst(load(t,{duration:12001})),/LATENCY/);
  const f=load(t);
  f.adapter.access=async()=>({});
  await assert.rejects(runBurst(f),/TENANT_ACCESS/);
  const drift=load(t);
  let count=0;
  const sample=drift.adapter.sample;
  drift.adapter.sample=async()=>({...await sample(),usedMiB:6000+(++count>1?1:0)});
  await assert.rejects(runBurst(drift),/VRAM_GROWTH/);
});
test('600 W capacity allows 86°C and rejects thermal faults on the first sample or peak',async t=>{
  const result=await runBurst(load(t,{metric:{temperatureC:86}}));
  assert.equal(result.stats.peakC,86);
  assert.equal(result.stats.completed,400);
  for(const [temperatureC,error] of [[88,/STEP3_TEMPERATURE/],[89,/STEP3_TEMPERATURE/],
    [90,/STEP3_THERMAL_HARD_STOP/],[94,/STEP3_THERMAL_HARD_STOP/]]){
    const f=load(t,{metric:{temperatureC}});
    f.adapter.request=async()=>assert.fail('unsafe launch');
    await assert.rejects(runBurst(f),error);
    const g=load(t);
    const peak={...await g.adapter.sample(),temperatureC};
    await assert.rejects(runBurst(load(t,{receipt:{peak}})),error);
  }
  for(const powerLimitW of [undefined,450,601]){
    await assert.rejects(runBurst(load(t,{metric:{temperatureC:86,powerLimitW}})),/STEP3_POWER_LIMIT/);
  }
});
test('stop and resume preserves checkpoints but cannot combine two incomplete windows',async t=>{
  const f=load(t);
  const signal={get aborted(){return f.time.now()>=Date.UTC(2020,0,1)+600000;}};
  const first=await runSoak({...f,signal});
  assert.equal(first.uninterrupted,false);
  const second=await runSoak({...f,resume:true,signal});
  assert.equal(second.window,2);
  assert.equal(second.total,0);
  const log=readFileSync(join(f.out,'progress.jsonl'),'utf8').trim().split('\n').map(s=>JSON.parse(s));
  assert.deepEqual(log.map(r=>r.type),['start','checkpoint','stop','restart','stop']);
  await assert.rejects(runSoak({...f,resume:true,commit:'d'.repeat(40)}),/RESUME/);
});
test('telemetry failure leaves a stop record and no completed soak',async t=>{
  const f=load(t);
  f.adapter.sample=async()=>({temperatureC:90});
  await assert.rejects(runSoak(f),/THERMAL_HARD_STOP/);
  assert.equal(JSON.parse(readFileSync(join(f.out,'progress.jsonl'),'utf8').trim().split('\n').at(-1)).type,'stop');
});
function web(t) {
  const root=fixture(t);
  const file=join(root,'route-speed-192.csv');
  writeFileSync(file,[speedHeader,...routePlan().map(row=>Object.values(row).join(','))].join('\n'));
  let now=0, last=-Infinity;
  const time={now:()=>now,sleep:async ms=>{now+=ms;}};
  let visits=0, closed=0;
  const adapter={staging:true,profilesSha256:sha('simulated'),open:async()=>({
    close:async()=>{closed++;},
    measure:async({route,strictly_below_ms})=>{
      assert.ok(now-last>=5000);
      last=now;
      const ms=Number(strictly_below_ms)-(visits++%40<2?0:1);
      return {ready:true,destination:route==='/tryon'?'/demo':route,
        status:['/terms/invalid','/missing-task3-page'].includes(route)?404:200,fcp:10,lcp:ms,content:10};
    },
  })};
  return {commit,time,root,out:fixture(t),adapter,counts:()=>[visits,closed]};
}
test('48 uninterrupted virtual hours, burst and all 192 cold/repeat groups satisfy the existing validator',async t=>{
  const f=load(t);
  const burst=await runBurst(f);
  const out=fixture(t);
  const soak=await runSoak({...f,out});
  const rows=readFileSync(join(out,'progress.jsonl'),'utf8').trim().split('\n').map(s=>JSON.parse(s));
  assert.equal(rows.filter(r=>r.type==='checkpoint').length,288);
  assert.equal(rows.at(-1).type,'complete');
  assert.equal(Date.parse(soak.soak.end)-Date.parse(soak.soak.start),soakMs);
  const w=web(t);
  const speed=await runSpeed(w);
  assert.deepEqual(w.counts(),[3840,1920]);
  assert.equal(speed.pageTimings.length,128);
  assert.equal(speed.slowMobileTimings.length,64);
  assert.equal(speed.underOneSecond,2432);
  combineCapacity(burst,soak,speed,commit);
  assert.throws(()=>combineCapacity(burst,{...soak,releaseCommit:'d'.repeat(40)},speed,commit),/MIXED_RELEASE/);
});
test('rate floors, overload response, missing visits and route edits cannot certify staging',async t=>{
  const f=web(t);
  await assert.rejects(runSpeed({...f,spacingMs:4999}),/RATE_LIMIT/);
  f.adapter.open=async()=>({measure:async()=>({throttled:true}),close:async()=>{}});
  await assert.rejects(runSpeed(f),/THROTTLED/);
  const bad=web(t);
  bad.adapter.open=async()=>({measure:async()=>{throw Error('timeout');},close:async()=>{}});
  await assert.rejects(runSpeed(bad),/ROUTE_SPEED/);
  writeFileSync(join(f.root,'route-speed-192.csv'),speedHeader);
  await assert.rejects(runSpeed(f),/CSV_SHAPE/);
});
test('dry runs never import an adapter, write outputs or access a service',()=>{
  for(const task of ['matrix','burst','soak','parity','speed']){
    const proc=spawnSync(process.execPath,['scripts/step3/cli.mjs',task,'--dry-run'],{encoding:'utf8'});
    assert.equal(proc.status,0,proc.stderr);
    assert.equal(JSON.parse(proc.stdout).dryRun,true);
  }
});
test('browser collector binds role, slow profile and ready selector on a mocked browser only',async()=>{
  const commands=[];
  const cdp={on(){},async send(key,value){commands.push([key,value]);}};
  let opened,ready,closed=false;
  const page={newCDPSession:async()=>cdp,addInitScript:async()=>{},goto:async()=>({status:()=>200}),
    locator:selector=>({first:()=>({waitFor:async()=>{ready=selector;}})}),
    evaluate:async()=>({fcp:100,lcp:300,content:400}),url:()=>'https://fixture.invalid/dashboard'};
  const browser={newContext:async args=>{
    opened=args;
    return {newPage:async()=>page,newCDPSession:async()=>cdp,close:async()=>{closed=true;}};
  }};
  const states={merchant:{cookies:[],origins:[]}};
  const driver=browserAdapter({browser,states,readySelector:()=>'.fixture',slow:{mbps:2,latencyMs:150,cpu:4}});
  const session=await driver.open({device:'mobile',connection:'slow-mobile',role:'merchant',route:'/dashboard'});
  assert.equal((await session.measure()).destination,'/dashboard');
  await session.close();
  assert.equal(opened.storageState,states.merchant);
  assert.ok(closed&&ready==='.fixture');
  assert.equal(commands.find(([k])=>k==='Network.emulateNetworkConditions')[1].latency,150);
  await assert.rejects(driver.open({role:'admin'}),/ROLE/);
});
