import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { requireDisposableDatabase } from '../lib/disposable-database';
import { reconcileFunding } from '../lib/developer-funding';
import { wallet, keyBudgets } from '../lib/developer-spend';
import { meteredRate } from '../lib/metered-api';
import { reserveTryOnUsage, releaseUndispatchedUsage } from '../lib/quota-reservations';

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
    const sourceRef=randomUUID();
    const funds={kind:'deposit',currency:'INR',amountMinor:100000,sourceRef};
    const deposit=event(funds);
    await assert.rejects(worker.$queryRaw`SELECT "passwordHash" FROM "User"`);
    await assert.rejects(worker.$executeRaw`UPDATE "DeveloperAccount" SET "approvedLimitMinor"=100`);
    await assert.rejects(worker.$executeRaw`DELETE FROM "DeveloperFundingEvent"`);
    await assert.rejects(send(deposit,db),/FUNDING_DATABASE_UNAVAILABLE/);
    await assert.rejects(reconcileFunding(worker,Buffer.from(JSON.stringify(deposit)),Buffer.alloc(64),publicKey),/UNVERIFIED/);
    await assert.rejects(send({...deposit,environment:'live'}),/INVALID_STATEMENT/);
    await assert.rejects(send({...deposit,signedAt:1}),/STALE_STATEMENT/);
    await assert.rejects(send({...deposit,amountMinor:99999}),/INVALID_AMOUNT/);
    await assert.rejects(send({...deposit,currency:'USD'}),/INVALID_AMOUNT/);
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
    const accepted=await request(userId,postpaid.id);
    assert.ok(accepted.ok);
    await releaseUndispatchedUsage(db,accepted.ticket);
    await send(event({kind:'revocation',revision:2}));
    await assert.rejects(send(event({kind:'mandate',revision:1,validUntil:Date.now()+86400000})),/STALE_MANDATE/);
    assert.deepEqual(await request(userId,postpaid.id),{ok:false,reason:'AUTOPAY_REQUIRED'});
    console.log('PASS verified mandate allows postpaid. A delayed activation cannot undo revocation');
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
    await assert.rejects(send(event({...funds,sourceRef:randomUUID()})),/FUNDING_SUSPENDED/);
    assert.deepEqual(await request(userId,a.keyId),{ok:false,reason:'FUNDING_SUSPENDED'});
    console.log('PASS active accounts and outstanding holds prevent closure refunds. A signed closure stops new work and refunds once');
    const other={...funds,userId:b.userId,customerId:b.customerId,sourceRef:randomUUID()};
    await send(event(other));
    await assert.rejects(send(event({...other,kind:'chargeback',sourceRef})),/INVALID_REVERSAL/);
    await send(event({...other,kind:'chargeback',amountMinor:1000}));
    assert.equal((await wallet(db,b.userId)).available,99000);
    assert.deepEqual(await request(b.userId,b.keyId),{ok:false,reason:'FUNDING_SUSPENDED'});
    console.log('PASS chargeback freezes new reservations despite a positive wallet, with deposit ownership enforced');
  } finally {
    await Promise.all([worker.$disconnect(),db.$disconnect()]);
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
