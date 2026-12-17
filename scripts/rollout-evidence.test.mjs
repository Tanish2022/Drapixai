import { websiteRoutes } from './lib/website-routes.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateRollout } from './lib/rollout-evidence.mjs';

const commit='a'.repeat(40);
const id=n=>n.toString(16).padStart(64,'0');
const run=(gate,data)=>validateRollout(gate,Buffer.from(JSON.stringify(data)),commit);
test('Operational evidence fails closed on identity, reliability, duration and speed',()=>{
  const pageTimings=websiteRoutes.flatMap(route=>['desktop','mobile'].flatMap(device=>['cold','repeat'].map(cache=>({
    route,device,cache,visits:20,underOneSecond:19,
  }))));
  const time=(i,delta)=>new Date(Date.UTC(2024,11,30)+Math.floor(i/4)*1000+delta).toISOString();
  const ok = {
    releaseCommit:commit,
    requests:Array.from({length:400},(_,i)=>({id:id(i),store:id(i%3),completed:i>=2,
      batch:Math.floor(i/4),startedAt:time(i,i%4),finishedAt:time(i,500)})),
    soak:{start:'2025-01-01T00:00:00Z',end:'2025-01-03T00:00:00Z',uninterrupted:true,logSha256:id(10)},
    loadLogSha256:id(11),isolationPassed:true,qualityPassed:true,latencyPassed:true,vramPassed:true,
    safeConcurrency:1,measuredOnStaging:true,websiteLogSha256:id(14),pageTimings,
    standardConnectionVisits:pageTimings.length*20,underOneSecond:pageTimings.length*19,
  };
  const evaluate = d=>run('three-tenant-gpu',d);
  evaluate(ok);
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
    startedAt:i<5?'2025-01-04T00:00:00Z':'2025-01-30T00:00:00Z',
    shoppers:20,delivered:50,usableDays:14,staffApproved:true,technicalPass:true,willingToPay:i<3,reviewSha256:id(50+i)}));
  const startingBrands=pilots.slice(0,10).map(p=>p.brand);
  const billingCycle={startingBrands,renewedBrands:startingBrands.slice(0,8),start:'2025-02-01T00:00:00Z',end:'2025-03-01T00:00:00Z',reconciled:true,ledgerSha256:id(101)};
  const ok={releaseCommit:commit,pilots,billingCycle,twentiethPilotAt:'2025-01-30T00:00:00Z',founderApproval:true,approvalSha256:id(102)};
  const evaluate=d=>run('controlled-pilot-approval',d);
  evaluate(ok);
  evaluate({...ok,billingCycle:{...billingCycle,start:'2025-01-31T00:00:00Z',end:'2025-02-28T00:00:00Z'}});
  for(const bad of [
    {billingCycle:{...billingCycle,start:'2025-03-01T00:00:00Z',end:'2025-03-29T00:00:00Z'}},
    {twentiethPilotAt:'2025-01-29T00:00:00Z'},
    {pilots:pilots.map((p,i)=>i===18?{brand:p.brand}:p)},
    {pilots:pilots.map((p,i)=>i===19?{...p,reviewSha256:pilots[0].reviewSha256}:p)},
    {pilots:pilots.map((p,i)=>i===1?{...p,acceptedAt:'2025-01-04T00:00:00Z'}:p)},
    {pilots:pilots.map((p,i)=>i===2?{...p,staffApprovedAt:'2025-01-05T00:00:00Z'}:p)},
    {founderApproval:false},{billingCycle:{...billingCycle,renewedBrands:startingBrands.slice(0,7)}},
    {pilots:pilots.slice(0,19)},...['shoppers','delivered','willingToPay','staffApproved'].map(field=>({
      pilots:[{...pilots[0],[field]:0},...pilots.slice(1)]}))]) assert.throws(()=>evaluate({...ok,...bad}));
});
