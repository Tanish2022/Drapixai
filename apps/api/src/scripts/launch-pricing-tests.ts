import assert from 'node:assert/strict';
import { trialOptions, publicTrialQuote, acceptInvitation, anniversary, afterRenewal, founderInvitation, quoteRenewal, postpaidCeiling } from '../lib/launch-pricing';

const now=new Date('2027-01-31T10:00:00Z');
const day=86400000;
const later=(millis:number)=>new Date(now.getTime()+millis);
assert.equal(anniversary(now,1).getUTCDate(),28);
assert.equal(anniversary(now,2).getUTCDate(),31);
assert.throws(()=>founderInvitation(1,now,true,false));
assert.throws(()=>founderInvitation(1,now,false,true));
const old=founderInvitation(20,now,true,true);
assert.throws(()=>acceptInvitation(old,later(3*day),'starter','sub'));
const award=acceptInvitation(old,now,'starter','sub');
const revised=acceptInvitation(founderInvitation(21,now,true,true),now,'starter','sub');
const rate={priceMinor:100000,quota:200,generationMs:15000,directCostAtFullQuotaMinor:45000,minMarginBps:3000};
const quote={tier:'starter' as const,mode:'standard' as const,award,subscriptionId:'sub',
  renewsAt:anniversary(now,1),rates:{standard:rate,hd:{...rate,priceMinor:170000,quota:100}}};
assert.equal(quoteRenewal(quote).percent,25);
assert.equal(quoteRenewal({...quote,mode:'hd'}).percent,25);
assert.equal(quoteRenewal({...quote,award:revised}).percent,20);
const hd=quoteRenewal({...quote,award:revised,mode:'hd'});
assert.deepEqual([hd.percent,hd.quota,hd.totalMinor],[15,100,144500]);
assert.equal(quoteRenewal({...quote,tier:'growth'}).percent,0);
assert.equal(quoteRenewal({...quote,subscriptionId:'new'}).percent,0);
assert.equal(quoteRenewal({...quote,renewsAt:anniversary(now,12)}).percent,0);
assert.equal(quoteRenewal({...quote,award:{...award,endedAt:later(1)}}).percent,0);
const grace=afterRenewal(afterRenewal(award,later(day),false),later(day*2),false);
assert.ok(afterRenewal(grace,later(day*4),true).endedAt);
assert.equal(quoteRenewal({...quote,award:grace,renewsAt:later(day*4)}).percent,0);
assert.equal(quoteRenewal({...quote,award:grace,renewsAt:later(day*4-1)}).percent,25);
assert.equal(afterRenewal(grace,later(day*4-1),true).endedAt,null);
assert.throws(()=>quoteRenewal({...quote,rates:{}}));
const enterprise={...quote,tier:'enterprise' as const,award:{...award,tier:'enterprise' as const}};
assert.equal(quoteRenewal({...enterprise,itemizedGpuMinor:40000}).totalMinor,85000);
assert.equal(quoteRenewal(enterprise).totalMinor,75000);
assert.throws(()=>quoteRenewal({...enterprise,rates:{standard:{...rate,directCostAtFullQuotaMinor:45001}}}));
assert.deepEqual([0,1,2,3,5,6].map(n=>postpaidCeiling(n,[1,2,3,4])),[1,2,2,3,3,4]);
const india=publicTrialQuote('IN','INR');
assert.deepEqual(india,{version:'public-v1',currency:'INR',feeMinor:1000,quota:50,days:10,quality:'standard'});
assert.equal(publicTrialQuote('US','USD').feeMinor,100);
assert.equal(publicTrialQuote('DE','EUR',94).feeMinor,94);
assert.equal(publicTrialQuote('DE','USD').feeMinor,100);
assert.throws(()=>publicTrialQuote('DE','INR',1000));
assert.throws(()=>publicTrialQuote('DE','EUR'));
const state={start:now,now:later(day*3),confirmed:50,held:0,scheduledDebit:'active' as const,
  firstPayment:'none' as const,mandateValid:true,reminderClaimed:false};
const early=trialOptions(india,state);
assert.equal(early.remaining,0);
assert.ok(early.offerEarlyUpgrade && !early.allowEarlyConfirmation && !early.scheduledConversionDue);
assert.ok(trialOptions(india,{...state,scheduledDebit:'suppressed'}).allowEarlyConfirmation);
assert.equal(trialOptions(india,{...state,confirmed:49,held:1}).offerEarlyUpgrade,false);
assert.throws(()=>trialOptions(india,{...state,held:1}));
assert.equal(trialOptions(india,{...state,now:later(day*8-1)}).reminderDue,false);
assert.ok(trialOptions(india,{...state,now:later(day*8)}).reminderDue);
assert.ok(trialOptions(india,{...state,now:later(day*10)}).scheduledConversionDue);
for (const patch of [{firstPayment:'unknown'},{firstPayment:'paid'},{firstPayment:'failed'},
  {mandateValid:false},{scheduledDebit:'cancelled'}] as const) {
  assert.equal(trialOptions(india,{...state,...patch,now:later(day*8)}).reminderDue,false);
  assert.equal(trialOptions(india,{...state,...patch,now:later(day*10)}).scheduledConversionDue,false);
}
console.log('PASS private public-trial terms, holds, voluntary upgrade and schedule suppression');
console.log('PASS anniversary, invitation, founder rates, grace, expiry, quality-specific quote, margin and cycle caps');
