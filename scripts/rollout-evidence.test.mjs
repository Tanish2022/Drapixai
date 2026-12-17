import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateRollout } from './lib/rollout-evidence.mjs';

const commit='a'.repeat(40);
const id=n=>n.toString(16).padStart(64,'0');
const run=(gate,data)=>validateRollout(gate,Buffer.from(JSON.stringify(data)),commit);
test('Operational evidence fails closed on identity, reliability, duration and speed',()=>{
  const ok = {
    releaseCommit:commit,
    requests:Array.from({length:400},(_,i)=>({id:id(i),store:id(i%3),completed:i>=2})),
    soak:{start:'2025-01-01T00:00:00Z',end:'2025-01-03T00:00:00Z',uninterrupted:true,logSha256:id(10)},
    loadLogSha256:id(11),isolationPassed:true,qualityPassed:true,latencyPassed:true,vramPassed:true,
    safeConcurrency:1,measuredOnStaging:true,standardConnectionVisits:100,underOneSecond:95,
  };
  const evaluate = d=>run('three-tenant-gpu',d);
  evaluate(ok);
  for(const bad of [{underOneSecond:94},{measuredOnStaging:false},{soak:{...ok.soak,uninterrupted:false}},
    {releaseCommit:'b'.repeat(40)},{requests:ok.requests.map((j,i)=>({...j,completed:i>=3}))},
    {requests:ok.requests.map(j=>({...j,id:id(0)}))}]) assert.throws(()=>evaluate({...ok,...bad}));
});
test('The starting cohort fixes the renewal denominator and pilot participation is measured per brand',()=>{
  const pilots=Array.from({length:20},(_,i)=>({brand:id(i),platform:['mobile','shopify','shopify','custom'][i]||'custom',
    shoppers:20,delivered:50,usableDays:14,staffApproved:true,technicalPass:true,willingToPay:i<3,reviewSha256:id(50+i)}));
  const startingBrands=pilots.slice(0,10).map(p=>p.brand);
  const billingCycle={startingBrands,renewedBrands:startingBrands.slice(0,8),start:'2025-02-01T00:00:00Z',end:'2025-03-01T00:00:00Z',reconciled:true,ledgerSha256:id(101)};
  const ok={releaseCommit:commit,pilots,billingCycle,twentiethPilotAt:'2025-01-30T00:00:00Z',founderApproval:true,approvalSha256:id(102)};
  const evaluate=d=>run('controlled-pilot-approval',d);
  evaluate(ok);
  for(const bad of [{founderApproval:false},{billingCycle:{...billingCycle,renewedBrands:startingBrands.slice(0,7)}},
    {pilots:pilots.slice(0,19)},...['shoppers','delivered','willingToPay','staffApproved'].map(field=>({
      pilots:[{...pilots[0],[field]:0},...pilots.slice(1)]}))]) assert.throws(()=>evaluate({...ok,...bad}));
});
