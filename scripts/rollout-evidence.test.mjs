import { websiteRoutes } from './lib/website-routes.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateRollout } from './lib/rollout-evidence.mjs';

const commit='a'.repeat(40);
const id=n=>n.toString(16).padStart(64,'0');
const run=(gate,data)=>validateRollout(gate,Buffer.from(JSON.stringify(data)),commit);
test('audit gate cannot clear the original incident using a good isolated report or PASS flag', () => {
  const report = (site, rows, enabled) => ({
    site, verifiedReadOnlyTarget:true, continuityPassed:true,
    audit:{rows,minimumRows:rows,verified:rows,malformed:0,anchorMatched:true,unverified:0,linkBreaks:0,firstError:null,firstInvalidEntryId:null,passed:true},
    mfa:{enabled,stored:enabled,aligned:true,activeKey:true,readable:enabled,passed:true},
  });
  const ok = {releaseCommit:commit,privateStaging:true,livePayments:false,
    original:report('original',796,2),isolated:report('isolated',242,8)};
  const verify = data => run('audit-chain-staging',data);
  verify(ok);
  const appended = structuredClone(ok);
  appended.isolated.audit.rows = appended.isolated.audit.verified = 253;
  verify(appended);
  const incident = structuredClone(ok);
  Object.assign(incident.original.audit,{unverified:1,firstError:'ENTRY_HASH_MISMATCH',firstInvalidEntryId:463,passed:false});
  incident.original.continuityPassed=false;
  assert.throws(()=>verify(incident),/AUDIT_TARGET/);
  incident.original.continuityPassed=true;
  incident.original.audit.passed=true;
  assert.throws(()=>verify(incident),/AUDIT_HISTORY/);
  for (const change of [
    e=>{e.isolated.audit.anchorMatched=null;}, e=>delete e.original, e=>delete e.isolated, e=>{e.original=e.isolated;},
    e=>{e.original.audit.rows=795;}, e=>{e.isolated.audit.rows=e.isolated.audit.verified=e.isolated.audit.minimumRows=241;},
    e=>{e.isolated.audit.verified=241;}, e=>{e.isolated.audit.malformed=1;},
    e=>{e.isolated.audit.anchorMatched=false;}, e=>{e.isolated.audit.minimumRows=243;},
    e=>{e.original.audit.linkBreaks=1;}, e=>{e.isolated.audit.unverified=1;},
    e=>{e.isolated.mfa.readable=7;}, e=>{e.original.mfa.activeKey=false;},
    e=>{e.original.mfa.stored=1;}, e=>{e.isolated.verifiedReadOnlyTarget=false;},
    e=>{e.livePayments=true;}, e=>{e.releaseCommit='b'.repeat(40);},
  ]) {
    const data=structuredClone(ok);
    change(data);
    assert.throws(()=>verify(data),/AUDIT_|WRONG_RELEASE/);
  }
});

test('containment requires three distinct rollback drills and preserves operator controls',()=>{
  const fallbackCommit='b'.repeat(40);
  const ok={
    releaseCommit:commit, fallbackCommit, privateStaging:true, livePayments:false, compatibilityVerified:true,
    checks:{queueSaturation:true,gpuOom:true,workerLoss:true,dependencyOutage:true,fifo:true,emergencyControl:true},
    rollback:Object.fromEntries(['functional','security','performance'].map((cause,i)=>[cause,{
      automatic:true,restoredCommit:fallbackCommit,retestPassed:true,recordsPreserved:true,
      manualPausePreserved:true,bothAdminsNotified:true,logSha256:id(i),
    }])),
    controls:{sharedOutage:'hold',briefSlowdown:'no-rollback',minorDefect:'no-rollback',
      deletionFailure:'alert-and-retry',unsafeFallback:'stop-and-escalate'},
  };
  const evaluate=e=>run('failure-containment',e);
  evaluate(ok);
  for (const patch of [{livePayments:true},{fallbackCommit:commit},{compatibilityVerified:false},
    {checks:{...ok.checks,fifo:false}},{controls:{...ok.controls,deletionFailure:'pause'}},
    {rollback:{...ok.rollback,security:ok.rollback.functional}}]) {
    assert.throws(()=>evaluate({...ok,...patch}));
  }
  for (const cause of Object.keys(ok.rollback)) {
    const broken=structuredClone(ok);
    broken.rollback[cause].manualPausePreserved=false;
    assert.throws(()=>evaluate(broken),/ROLLBACK_UNVERIFIED/);
  }
});

test('Operational evidence fails closed on identity, reliability, duration and speed',()=>{
  const pageTimings=websiteRoutes.flatMap(route=>['desktop','mobile'].flatMap(device=>['cold','repeat'].map(cache=>({
    route,device,cache,visits:20,underOneSecond:19,
  }))));
  const time=(i,delta)=>new Date(Date.UTC(2024,11,30)+Math.floor(i/4)*1000+delta).toISOString();
  const slowMobileTimings=websiteRoutes.flatMap(route=>['cold','repeat'].map(cache=>({
    route,cache,visits:20,within2500ms:19,
  })));
  const ok = {
    releaseCommit:commit,
    requests:Array.from({length:400},(_,i)=>({id:id(i),store:id(i%3),completed:i>=2,
      batch:Math.floor(i/4),startedAt:time(i,i%4),finishedAt:time(i,500)})),
    soak:{start:'2025-01-01T00:00:00Z',end:'2025-01-03T00:00:00Z',uninterrupted:true,logSha256:id(10)},
    loadLogSha256:id(11),isolationPassed:true,qualityPassed:true,latencyPassed:true,vramPassed:true,
    safeConcurrency:1,measuredOnStaging:true,websiteLogSha256:id(14),pageTimings,slowMobileTimings,
    standardConnectionVisits:pageTimings.length*20,underOneSecond:pageTimings.length*19,
  };
  const evaluate = d=>run('three-tenant-gpu',d);
  evaluate(ok);
  assert.throws(()=>evaluate({...ok,soak:{...ok.soak,start:time(0,0)}}),/SOAK_OVERLAPS_BURST/);
  assert.throws(()=>evaluate({...ok,slowMobileTimings:slowMobileTimings.slice(1)}),/SLOW_MOBILE_COVERAGE/);
  assert.throws(()=>evaluate({...ok,slowMobileTimings:slowMobileTimings.map((r,i)=>
    ({...r,within2500ms:i===0?18:20}))}),/SLOW_MOBILE_SPEED/);
  for(const bad of [
    {pageTimings:pageTimings.slice(1)},
    {pageTimings:[pageTimings[1],...pageTimings.slice(1)]},
    {pageTimings:pageTimings.map((r,i)=>({...r,underOneSecond:i===0?18:i===1?20:19}))},
    {requests:ok.requests.map((j,i)=>i===0?{...j,finishedAt:time(0,2)}:j)},
    {requests:ok.requests.map(j=>({...j,batch:1}))},
    {underOneSecond:94},{measuredOnStaging:false},{soak:{...ok.soak,uninterrupted:false}},
    {releaseCommit:'b'.repeat(40)},{requests:ok.requests.map((j,i)=>({...j,completed:i>=3}))},
    {requests:ok.requests.map(j=>({...j,id:id(0)}))}]) assert.throws(()=>evaluate({...ok,...bad}));
});
test('The starting cohort fixes the renewal denominator and pilot participation is measured per brand',()=>{
  const pilots=Array.from({length:20},(_,i)=>({brand:id(i),platform:['mobile','shopify','shopify','custom'][i]||'custom',
    invitedAt:'2025-01-01T00:00:00Z',acceptedAt:'2025-01-02T00:00:00Z',staffApprovedAt:'2025-01-03T00:00:00Z',
    startedAt:i===0?'2025-01-04T00:00:00Z':i<5?'2025-01-10T00:00:00Z':'2025-01-30T00:00:00Z',
    reviewedAt:i===0?'2025-01-09T00:00:00Z':i<5?'2025-01-28T00:00:00Z':undefined,freePilot:i<5,
    shoppers:20,delivered:50,usableDays:i===0?5:14,staffApproved:true,technicalPass:true,willingToPay:i<3,reviewSha256:id(50+i)}));
  const startingBrands=pilots.slice(0,10).map(p=>p.brand);
  const billingCycle={startingBrands,renewedBrands:startingBrands.slice(0,8),start:'2025-02-01T00:00:00Z',end:'2025-03-01T00:00:00Z',reconciled:true,ledgerSha256:id(101)};
  const ok={releaseCommit:commit,pilots,billingCycle,firstPaidInvitationAt:'2025-01-29T00:00:00Z',
    twentiethPilotAt:'2025-01-30T00:00:00Z',founderApproval:true,approvalSha256:id(102)};
  const evaluate=d=>run('controlled-pilot-approval',d);
  evaluate(ok);
  // Later brands still need staff clearance. Paid usage can exceed 120.
  const laterPilot=patch=>pilots.map((p,i)=>i===19?{...p,...patch}:p);
  evaluate({...ok,pilots:laterPilot({shoppers:0,delivered:0,usableDays:1})});
  evaluate({...ok,pilots:laterPilot({delivered:121})});
  assert.throws(()=>evaluate({...ok,pilots:laterPilot({staffApproved:false})}),/PILOT_SEQUENCE/);
  const freePilot=patch=>evaluate({...ok,pilots:pilots.map((p,i)=>i===2?{...p,...patch}:p)});
  assert.throws(()=>evaluate({...ok,pilots:pilots.map((p,i)=>
    i===5?{...p,startedAt:'2025-01-25T00:00:00Z'}:p)}),/FIVE_PILOT_REVIEW/);
  const extension={agreementSha256:id(500),extraDays:2,deliveredAtApproval:45};
  freePilot({usableDays:16,extension});
  assert.throws(()=>freePilot({usableDays:15}),/PILOT_EXTENSION/);
  assert.throws(()=>freePilot({usableDays:17,extension}),/PILOT_EXTENSION/);
  assert.throws(()=>freePilot({usableDays:16,extension,delivered:121}),/PILOT_LIMITS/);
  assert.throws(()=>freePilot({usableDays:16,extension:{...extension,deliveredAtApproval:120},delivered:120}),/PILOT_EXTENSION/);
  assert.throws(()=>freePilot({freePilot:false}),/PILOT_LIMITS/);
  assert.throws(()=>freePilot({reviewedAt:'2025-01-30T00:00:00Z'}),/PILOT_REVIEW_SEQUENCE/);
  assert.throws(()=>evaluate({...ok,firstPaidInvitationAt:undefined}),/PILOT_REVIEW_SEQUENCE/);
  assert.throws(()=>evaluate({...ok,pilots:[{...pilots[0],reviewedAt:'2025-01-11T00:00:00Z'},...pilots.slice(1)]}),/FIRST_PILOT_REVIEW/);
  // A late arrival cannot replace a starting payer to rescue retention.
  const late={...pilots[19],brand:id(200),reviewSha256:id(201),startedAt:'2025-02-15T00:00:00Z'};
  evaluate({...ok,pilots:[...pilots,late]});
  const backfilled={...billingCycle,startingBrands:[...startingBrands.slice(0,9),late.brand]};
  assert.throws(()=>evaluate({...ok,pilots:[...pilots,late],billingCycle:backfilled}),/RETENTION/);
  const eleven=pilots.slice(0,11).map(p=>p.brand);
  const renewals=n=>evaluate({...ok,billingCycle:{...billingCycle,startingBrands:eleven,renewedBrands:eleven.slice(0,n)}});
  assert.throws(()=>renewals(8),/RETENTION/);
  renewals(9);
  evaluate({...ok,billingCycle:{...billingCycle,start:'2025-01-31T00:00:00Z',end:'2025-02-28T00:00:00Z'}});
  for(const bad of [
    {billingCycle:{...billingCycle,start:'2025-03-01T00:00:00Z',end:'2025-03-29T00:00:00Z'}},
    {twentiethPilotAt:'2025-01-29T00:00:00Z'},
    {pilots:pilots.map((p,i)=>i===18?{brand:p.brand}:p)},
    {pilots:pilots.map((p,i)=>i===19?{...p,reviewSha256:pilots[0].reviewSha256}:p)},
    {pilots:pilots.map((p,i)=>i===1?{...p,acceptedAt:'2025-01-04T00:00:00Z'}:p)},
    {pilots:pilots.map((p,i)=>i===2?{...p,staffApprovedAt:'2025-01-11T00:00:00Z'}:p)},
    {founderApproval:false},{billingCycle:{...billingCycle,renewedBrands:startingBrands.slice(0,7)}},
    {pilots:pilots.slice(0,19)},...['shoppers','delivered','willingToPay','staffApproved'].map(field=>({
      pilots:[{...pilots[0],[field]:0},...pilots.slice(1)]}))]) assert.throws(()=>evaluate({...ok,...bad}));
});
