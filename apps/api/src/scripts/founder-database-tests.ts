import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { requireDisposableDatabase } from '../lib/disposable-database';
import { registerFounder, founderPercent, registrationOffers, renewalOffer, syncFounder } from '../lib/founders';
import { lockBillingAccount } from '../lib/billing-lock';
import { trialIdentities } from '../lib/store-ownership';
import { getMonthlyPriceMinor } from '../lib/plans';

async function main() {
  const url = requireDisposableDatabase(process.env);
  assert.equal(process.env.NODE_ENV,'test');
  const db = new PrismaClient({datasourceUrl:url});
  const other = new PrismaClient({datasourceUrl:url});
  const create = async (rank:number,domain='shop-'+rank+'.com',issuedAt=new Date())=>{
    const user=await db.user.create({data:{email:randomUUID()+'@example.invalid',passwordHash:'fixture',
      planType:'none',emailVerifiedAt:new Date(),verifiedStoreDomain:domain,storeVerifiedAt:new Date()}});
    await db.founderInvitation.create({data:{userId:user.id,rank,issuedAt,storeHash:trialIdentities(user,[])[0]}});
    return user.id;
  };
  try {
    assert.equal(await db.founderAward.count(),0);
    const first = await create(1);
    process.env.DRAPIXAI_PUBLIC_REGISTRATION_ENABLED='0';
    process.env.DRAPIXAI_FOUNDER_REGISTRATION_ENABLED='1';
    assert.deepEqual(await registerFounder(db,first,'starter'),{error:'REGISTRATION_CLOSED'});
    assert.equal(await db.founderAward.count(),0);
    process.env.DRAPIXAI_PUBLIC_REGISTRATION_ENABLED='1';
    const expired = await create(100,undefined,new Date(Date.now()-72*3600000));
    assert.deepEqual(await registerFounder(db,expired,'starter'),{error:'INVITATION_EXPIRED'});
    const unverified = await create(101);
    await db.user.update({where:{id:unverified},data:{storeVerifiedAt:null}});
    assert.deepEqual(await registerFounder(db,unverified,'starter'),{error:'STORE_VERIFICATION_REQUIRED'});
    const original = {slot:1,cohort:'original'};
    assert.deepEqual(await registerFounder(db,first,'starter'),original);
    assert.deepEqual(await registerFounder(other,first,'starter'),original);
    assert.deepEqual(await registerFounder(db,first,'growth'),{error:'FOUNDER_ALREADY_REGISTERED'});
    const alias=await create(102,'www.shop-1.com');
    assert.deepEqual(await registerFounder(db,alias,'starter'),{error:'STORE_ALREADY_REGISTERED'});
    console.log('PASS Registration gate, invitation expiry, ownership, canonical aliases, plan lock and idempotency');
    for(let i=2;i<=19;i++) assert.deepEqual(await registerFounder(db,await create(i),'starter'),{slot:i,cohort:'original'});
    const users = await Promise.all(Array.from({length:8},(_,i)=>create(21+i)));
    const results = await Promise.all(users.map((id,i)=>registerFounder(i%2?db:other,id,'starter')));
    assert.equal(results.filter(r=>'slot' in r && r.slot===20).length,1);
    assert.equal(results.filter(r=>'error' in r && r.error==='FOUNDER_SOLD_OUT').length,7);
    const extra = await create(29);
    assert.deepEqual(await registerFounder(db,extra,'starter'),{error:'FOUNDER_SOLD_OUT'});
    await assert.rejects(db.founderAward.create({data:{userId:extra,slot:21,tier:'starter',cohort:'revised',registeredAt:new Date()}}),/check constraint/i);
    assert.equal(await db.founderAward.count(),20);
    console.log('PASS Eight concurrent merchants on two clients race for slot 20, one wins, SQL rejects slot 21');
    const read = (slot:number)=>db.founderAward.findUniqueOrThrow({where:{slot}});
    const last = await read(20);
    const now = new Date();
    assert.equal(founderPercent(last,'starter','standard',now),20);
    assert.equal(founderPercent(last,'starter','hd',now),15);
    assert.equal(founderPercent(last,'growth','standard',now),0);
    assert.equal(founderPercent(await read(1),'starter','hd',now),25);
    Object.assign(process.env,{DRAPIXAI_API_ENVIRONMENT:'sandbox',DRAPIXAI_RAZORPAY_BILLING_ENABLED:'1',
      DRAPIXAI_RAZORPAY_KEY_ID:'rzp_test_Fixture',DRAPIXAI_RAZORPAY_TOTAL_COUNT:'24',
      DRAPIXAI_RAZORPAY_PLAN_STARTER_INR:'plan_Base',DRAPIXAI_RAZORPAY_FOUNDER_PLAN_STARTER_INR_STANDARD_25:'plan_Founder'});
    const [offer] = await registrationOffers(db,first);
    const price=getMonthlyPriceMinor('starter','INR');
    assert.equal(offer.monthlyAmountMinor,price-Math.round(price/4));
    assert.equal(offer.totalCount,12);
    assert.deepEqual(await registrationOffers(db,last.userId),[]);
    console.log('PASS Original and revised discounts, twelve monthly charges, no full-price fallback');
    const due = new Date(Date.now()-3600000);
    const receipt = {invoiceId:'inv_Test',paymentId:'pay_Test',paidAt:due};
    const sync = (userId:number,paidAt:Date|null,cancelled=false)=>db.$transaction(async tx=>{
      await lockBillingAccount(tx,userId);
      return syncFounder(tx,userId,'starter','sub_'+userId,due,cancelled,{trial:receipt,
        renewal:paidAt ? {...receipt,paidAt,start:due,end:new Date(+due+30*86400000)} : null});
    });
    // No HD entitlement or provider call. Exercise pricing and paid reconciliation
    // against persisted awards at fixed renewal boundaries.
    const member = await read(2);
    const uid = member.userId, sub = 'sub_'+uid;
    const start = new Date('2028-01-01T00:00:00Z');
    const feb = new Date('2028-02-01T00:00:00Z'), mar = new Date('2028-03-01T00:00:00Z');
    const apr = new Date('2028-04-01T00:00:00Z');
    const charge = (from:Date,to:Date) => ({trial:null,renewal:{...receipt,start:from,end:to,paidAt:from}});
    await db.$transaction(async tx=>{
      await lockBillingAccount(tx,uid);
      assert(await syncFounder(tx,uid,'starter',sub,start,false,{...charge(start,feb),trial:receipt}));
    });
    const active = await read(2);
    const hd = {plan:'starter',currency:'INR',quality:'hd',monthlyAmountMinor:20000,totalCount:24,planId:'plan_HD'} as const;
    assert.equal(renewalOffer(hd,active,sub,feb),null);
    Object.assign(process.env,{DRAPIXAI_RAZORPAY_FOUNDER_PLAN_STARTER_INR_HD_25:'plan_OriginalHD',
      DRAPIXAI_RAZORPAY_FOUNDER_PLAN_STARTER_INR_HD_15:'plan_RevisedHD',
      DRAPIXAI_RAZORPAY_FOUNDER_PLAN_STARTER_INR_STANDARD_20:'plan_RevisedStandard'});
    const revised = {...active,cohort:'revised'};
    assert.equal(renewalOffer(hd,revised,sub,feb)?.monthlyAmountMinor,17000);
    assert.equal(renewalOffer({...hd,quality:'standard'},revised,sub,feb)?.monthlyAmountMinor,16000);
    const next = renewalOffer(hd,active,sub,feb)!;
    assert.equal(next.monthlyAmountMinor,15000);
    assert.equal(next.planId,'plan_OriginalHD');
    const change = await db.subscriptionChange.create({data:{userId:uid,subscriptionId:sub,effectiveAt:feb,
      plan:'starter',quality:'hd',providerPlanId:next.planId,currency:'INR',amountMinor:15000,requestHash:randomUUID(),status:'scheduled'}});
    await db.$transaction(async tx=>{
      await lockBillingAccount(tx,uid);
      assert(await syncFounder(tx,uid,'starter',sub,start,false,charge(feb,mar),change));
      await tx.subscriptionChange.update({where:{id:change.id},data:{status:'applied'}});
    });
    const kept = await read(2);
    assert.deepEqual(kept.endsAt,active.endsAt);
    assert.deepEqual(kept.dueAt,mar);
    assert.equal(founderPercent(kept,'starter','hd',mar),25);
    const full = {...hd,plan:'growth',planId:'plan_GrowthHD'} as const;
    assert.deepEqual(renewalOffer(full,kept,sub,mar),full);
    const tierChange = await db.subscriptionChange.create({data:{userId:uid,subscriptionId:sub,effectiveAt:mar,
      plan:'growth',quality:'hd',providerPlanId:full.planId,currency:'INR',amountMinor:20000,requestHash:randomUUID(),status:'scheduled'}});
    assert.equal((await read(2)).forfeitedAt,null);
    await db.$transaction(async tx=>{
      await lockBillingAccount(tx,uid);
      assert.equal(await syncFounder(tx,uid,'growth',sub,start,false,charge(mar,apr)),false);
      assert.equal(await syncFounder(tx,uid,'growth',sub,start,false,charge(mar,apr),{...tierChange,status:'rejected'}),false);
      assert(await syncFounder(tx,uid,'growth',sub,start,false,charge(mar,apr),tierChange));
      const applied = await tx.subscriptionChange.update({where:{id:tierChange.id},data:{status:'applied'}});
      assert(await syncFounder(tx,uid,'growth',sub,start,false,charge(mar,apr),applied));
    });
    const lost = await read(2);
    assert.deepEqual(lost.forfeitedAt,mar);
    assert.deepEqual(renewalOffer(hd,lost,sub,apr),hd);
    console.log('PASS quality change preserves cohort and expiry, paid tier switch forfeits once without blocking replay');
    const boundary = new Date(+due+72*3600000);
    await sync(first,null);
    assert.equal(founderPercent(await read(1),'starter','standard',boundary),0);
    assert.equal(await sync(first,new Date(+boundary-1)),true);
    const renewed=await read(1);
    assert.equal(founderPercent(renewed,'starter','standard',boundary),25);
    assert.equal(founderPercent(renewed,'starter','standard',renewed.endsAt!),0);
    await sync(first,null,true);
    await sync(first,now);
    assert.equal(founderPercent(await read(1),'starter','standard',now),0);
    assert.equal(await sync(last.userId,boundary),false);
    assert.equal(await sync(last.userId,now),false);
    assert.ok((await read(20)).forfeitedAt);
    assert.deepEqual(await registerFounder(db,extra,'starter'),{error:'FOUNDER_SOLD_OUT'});
    console.log('PASS Grace cutoff, anniversary, permanent cancellation, delayed replay and no slot recycling');
  } finally { await Promise.all([db.$disconnect(),other.$disconnect()]); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
