import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { requireDisposableDatabase } from '../lib/disposable-database';
import { reconcileFunding } from '../lib/developer-funding';
import { wallet, keyBudgets } from '../lib/developer-spend';
import { meteredRate } from '../lib/metered-api';
import { reserveTryOnUsage, releaseUndispatchedUsage, markUsageDispatched } from '../lib/quota-reservations';

async function main() {
  const database = requireDisposableDatabase(process.env);
  assert.equal(process.env.NODE_ENV,'test');
  const target = new URL(database);
  assert.equal(target.pathname,'/drapixai_billing_test');
  const db=new PrismaClient({datasourceUrl:database});
  target.username='drapixai_staging_funding';
  target.password=process.env.FIXTURE_FUNDING_PASSWORD!;
  const worker=new PrismaClient({datasourceUrl:target.href});
  const {privateKey, publicKey}=generateKeyPairSync('ed25519');
  process.env.DRAPIXAI_METERED_API_ENABLED='1';
  const previousFetch = globalThis.fetch;
  const payments = new Map<string,Record<string,unknown>>();
  Object.assign(process.env,{DRAPIXAI_API_ENVIRONMENT:'sandbox',DRAPIXAI_RAZORPAY_BILLING_ENABLED:'1',
    DRAPIXAI_RAZORPAY_KEY_ID:'rzp_test_Fixture',DRAPIXAI_RAZORPAY_KEY_SECRET:randomUUID(),
    DRAPIXAI_RAZORPAY_ACCOUNT_ID:'acc_Fixture',DRAPIXAI_POSTPAID_CEILINGS_INR_MINOR:'800,1600,2400,3200'});
  globalThis.fetch = async (url,options)=>{
    const payment = payments.get(String(url));
    if (!payment || options?.method!=='GET') throw Error('UNEXPECTED_PAYMENT_REQUEST');
    return Response.json(payment);
  };
  const proof = (customerId:string,currency='INR',amount=100000)=>{
    const id='pay_'+randomBytes(12).toString('hex');
    const payment={id,entity:'payment',status:'captured',captured:true,amount,currency,amount_refunded:0,
      notes:{drapixai_wallet_customer:customerId},created_at:Math.floor(Date.now()/1000),method:'card'};
    payments.set('https://api.razorpay.com/v1/payments/'+id,payment);
    return payment;
  };
  const make = async () => {
    const user=await db.user.create({data:{email:randomUUID()+'@example.invalid',passwordHash:'fixture',
      planType:'api_metered',merchantMfaEnabled:true}});
    const key=await db.apiKey.create({data:{userId:user.id,kind:'manual',fundingMode:'prepaid',serviceQuality:'standard',
      monthlyLimitMinor:500000,domainWhitelist:'server.invalid',keyHash:randomBytes(32).toString('hex')}});
    return {userId:user.id,customerId:user.customerId,keyId:key.id};
  };
  try {
    const a=await make(), b=await make();
    const {userId,customerId}=a;
    const event=(data:object)=>({version:1,environment:'sandbox',database:'drapixai_billing_test',
      signedAt:Date.now(),eventRef:randomUUID(),operationRef:randomUUID(),userId,customerId,...data});
    const send=(data:object,client=worker)=>{
      const body=Buffer.from(JSON.stringify(data));
      return reconcileFunding(client,body,sign(null,body,privateKey),publicKey);
    };
    const inr = proof(customerId);
    const sourceRef=inr.id;
    const funds={kind:'deposit',currency:'INR',amountMinor:100000,sourceRef};
    const provider={provider:'razorpay',mode:'test',accountId:'acc_Fixture'};
    const deposit=event({...funds,...provider});
    await assert.rejects(worker.$queryRaw`SELECT "passwordHash" FROM "User"`);
    await assert.rejects(worker.$executeRaw`UPDATE "DeveloperAccount" SET "approvedLimitMinor"=100`);
    await assert.rejects(worker.$executeRaw`DELETE FROM "DeveloperFundingEvent"`);
    await assert.rejects(send(deposit,db),/FUNDING_DATABASE_UNAVAILABLE/);
    await assert.rejects(reconcileFunding(worker,Buffer.from(JSON.stringify(deposit)),Buffer.alloc(64),publicKey),/UNVERIFIED/);
    await assert.rejects(send({...deposit,environment:'live'}),/INVALID_STATEMENT/);
    await assert.rejects(send({...deposit,signedAt:1}),/STALE_STATEMENT/);
    await assert.rejects(send({...deposit,amountMinor:99999}),/INVALID_AMOUNT/);
    await assert.rejects(send({...deposit,currency:'USD'}),/PAYMENT_MISMATCH/);
    await assert.rejects(send({...deposit,accountId:'acc_Other'}),/INVALID_PROVIDER/);
    await assert.rejects(send({...deposit,mode:'live'}),/INVALID_PROVIDER/);
    await assert.rejects(send({...deposit,sourceRef:proof(b.customerId).id}),/PAYMENT_MISMATCH/);
    inr.captured=false;
    await assert.rejects(send(deposit),/PAYMENT_MISMATCH/);
    inr.captured=true;
    await assert.rejects(send({...deposit,customerId:b.customerId}),/INVALID_ACCOUNT/);
    console.log('PASS isolated role denies account secrets, credit increases and edits to funding history. Invalid signatures, scope, time and amounts fail');
    const states=await Promise.all([send(deposit),send(deposit)]);
    assert.deepEqual(states.sort(),['duplicate','recorded']);
    assert.equal(await send({...deposit,eventRef:randomUUID()}),'duplicate');
    await assert.rejects(send({...deposit,amountMinor:100001}),/CONFLICT/);
    assert.equal((await wallet(db,userId)).balance,100000);
    assert.equal((await wallet(db,b.userId)).balance,0);
    console.log('PASS concurrent settlement is idempotent, including a new delivery ID. The other account stays unchanged');
    const request=(id:number,keyId:number)=>reserveTryOnUsage(db,id,keyId,randomUUID(),'tryon',new Date(),true);
    const postpaid=await db.apiKey.create({data:{userId,kind:'manual',fundingMode:'postpaid',serviceQuality:'standard',
      monthlyLimitMinor:500000,domainWhitelist:'server.invalid',keyHash:randomBytes(32).toString('hex')}});
    await db.developerAccount.update({where:{userId},data:{approvedLimitMinor:50000}});
    await send(event({kind:'mandate',revision:1,validUntil:Date.now()+86400000}));
    const approved=process.env.DRAPIXAI_POSTPAID_CEILINGS_INR_MINOR!;
    for (const invalid of ['', '800,1600,1200,3200', '1e9,1e9,1e9,1e9']) {
      process.env.DRAPIXAI_POSTPAID_CEILINGS_INR_MINOR=invalid;
      assert.deepEqual(await request(userId,postpaid.id),{ok:false,reason:'ACCOUNT_CREDIT_LIMIT'});
    }
    process.env.DRAPIXAI_POSTPAID_CEILINGS_INR_MINOR=approved;
    const accepted=await request(userId,postpaid.id);
    assert.ok(accepted.ok);
    assert.deepEqual(await request(userId,postpaid.id),{ok:false,reason:'ACCOUNT_CREDIT_LIMIT'});
    await send(event({kind:'revocation',revision:2}));
    await assert.rejects(markUsageDispatched(db,accepted.ticket));
    await releaseUndispatchedUsage(db,accepted.ticket);
    await assert.rejects(send(event({kind:'mandate',revision:1,validUntil:Date.now()+86400000})),/STALE_MANDATE/);
    assert.deepEqual(await request(userId,postpaid.id),{ok:false,reason:'AUTOPAY_REQUIRED'});
    console.log('PASS verified mandate allows postpaid. A delayed activation cannot undo revocation');
    await send(event({kind:'mandate',revision:3,validUntil:Date.now()+86400000}));
    for (const [cycle,limit] of [1,2,2,3,3,3,4].entries()) {
      const holds=[];
      for(let i=0;i<limit;i++) {
        const held=await request(userId,postpaid.id);
        assert.ok(held.ok);
        holds.push(held.ticket);
      }
      assert.deepEqual(await request(userId,postpaid.id),{ok:false,reason:'ACCOUNT_CREDIT_LIMIT'});
      const end = new Date(Date.UTC(2023,cycle+1,1));
      const bill=await db.apiUsageBill.create({data:{userId,periodStart:new Date(Date.UTC(2023,cycle,1)),
        periodEnd:end,issuedAt:end,units:1,amountMinor:800}});
      assert.deepEqual(await request(userId,postpaid.id),{ok:false,reason:'PRIOR_BILL_UNPAID'});
      await assert.rejects(markUsageDispatched(db,holds[0]));
      for(const ticket of holds) await releaseUndispatchedUsage(db,ticket);
      await db.apiUsageBill.update({where:{id:bill.id},data:{paidAt:end,paymentId:'pay_'+randomBytes(12).toString('hex')}});
    }
    console.log('PASS Tax-inclusive holds hit exact caps, unpaid bills stop dispatch, paid cycles 1/3/6 unlock higher limits');
    const usd=await make();
    await db.developerAccount.create({data:{userId:usd.userId,currency:'USD',unitMinor:17}});
    const {keyId,...identity}=usd;
    const paymentRef=proof(usd.customerId,'USD',1000).id;
    const statement=event({...provider,...funds,...identity,currency:'USD',amountMinor:1000,sourceRef:paymentRef});
    await assert.rejects(send({...statement,amountMinor:999}),/INVALID_AMOUNT/);
    await assert.rejects(send({...statement,currency:'INR',amountMinor:100000,sourceRef:proof(usd.customerId).id}),/CURRENCY_MISMATCH/);
    assert.equal(await send(statement),'recorded');
    await db.walletDeposit.update({where:{paymentRef},data:{createdAt:new Date('2015-01-01')}});
    const second = await db.apiKey.create({data:{userId:usd.userId,kind:'manual',fundingMode:'prepaid',serviceQuality:'standard',
      monthlyLimitMinor:17,domainWhitelist:'server.invalid',keyHash:randomBytes(32).toString('hex')}});
    const one=await request(usd.userId,keyId), two=await request(usd.userId,second.id);
    assert.ok(one.ok && two.ok);
    assert.deepEqual(await wallet(db,usd.userId),{balance:1000,held:34,available:966});
    assert.deepEqual(await request(usd.userId,second.id),{ok:false,reason:'KEY_BUDGET_EXCEEDED'});
    await releaseUndispatchedUsage(db,one.ticket);
    await releaseUndispatchedUsage(db,two.ticket);
    console.log('PASS USD minimum, currency isolation, two keys share non-expiring credit and gross per-key caps');
    const refund=event({...funds,kind:'refund'});
    await assert.rejects(send(refund),/REFUND_NOT_ELIGIBLE/);
    const held=await request(userId,a.keyId);
    assert.ok(held.ok);
    const key=(await keyBudgets(db,userId,new Date())).find(k=>k.id===a.keyId);
    assert.equal(key?.heldMinor,meteredRate);
    assert.equal(key?.remainingMinor,500000-meteredRate);
    await assert.rejects(send(event({kind:'closure'})),/CLOSURE_PENDING/);
    await releaseUndispatchedUsage(db,held.ticket);
    await send(event({kind:'closure'}));
    await send(refund);
    assert.equal(await send(refund),'duplicate');
    assert.equal((await wallet(db,userId)).available,0);
    await assert.rejects(send(event({...funds,...provider,sourceRef:proof(customerId).id})),/FUNDING_SUSPENDED/);
    assert.deepEqual(await request(userId,a.keyId),{ok:false,reason:'FUNDING_SUSPENDED'});
    console.log('PASS active accounts and outstanding holds prevent closure refunds. A signed closure stops new work and refunds once');
    const other={...funds,userId:b.userId,customerId:b.customerId,sourceRef:proof(b.customerId).id};
    await send(event({...other,...provider}));
    await assert.rejects(send(event({...other,kind:'chargeback',sourceRef})),/INVALID_REVERSAL/);
    await send(event({...other,kind:'chargeback',amountMinor:1000}));
    assert.equal((await wallet(db,b.userId)).available,99000);
    assert.deepEqual(await request(b.userId,b.keyId),{ok:false,reason:'FUNDING_SUSPENDED'});
    console.log('PASS chargeback freezes new reservations despite a positive wallet, with deposit ownership enforced');
  } finally {
    globalThis.fetch=previousFetch;
    await Promise.all([worker.$disconnect(),db.$disconnect()]);
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
