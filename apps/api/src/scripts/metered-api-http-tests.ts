import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { issueApiKeyForUser, issuePublicApiToken, issueGenericStorefrontToken } from '../lib/api-key-auth';
import { CURRENT_TERMS, recordAccountTermsAcceptance } from '../lib/account-terms';
import { completePublicTryOn, PUBLIC_TRYON_ROUTE } from '../lib/public-tryon-completion';
import { reserveTryOnUsage, markUsageDispatched, commitTryOnResultUsage, deliveryDigest } from '../lib/quota-reservations';
import { issueMonthlyApiBills, meteredRate } from '../lib/metered-api';

// Called only by the disposable, loopback Razorpay fixture.
export async function verifyMeteredHttp(db: PrismaClient, origin: string, localFetch: typeof fetch) {
  const merchant = await db.user.create({ data: { email: 'metered-api@example.invalid',
    passwordHash: 'fixture', emailVerifiedAt: new Date(), planType: 'none' } });
  await db.$transaction(tx => recordAccountTermsAcceptance(tx, merchant.id,
    { accepted: true, version: CURRENT_TERMS.version, documentHash: CURRENT_TERMS.documentHash }, 'authenticated_account'));
  const key = await issueApiKeyForUser(db, merchant.id, { kind: 'dashboard' });
  const headers = { authorization: 'Bearer ' + key, 'content-type': 'application/json',
    'x-drapixai-dashboard-proxy-token': process.env.DRAPIXAI_DASHBOARD_PROXY_TOKEN! };
  const api = (route: string, body?: object) => localFetch(origin + '/billing/metered' + route,
    { headers, method: body ? 'POST' : 'GET', body: body && JSON.stringify(body) });
  const terms = { consent: true, currency: 'INR', unitAmountMinor: meteredRate };
  assert.equal((await api('/enroll', terms)).status, 503);
  process.env.DRAPIXAI_METERED_API_ENABLED = '1';
  process.env.DRAPIXAI_TRYON_INTAKE_ENABLED = '1';
  assert.equal((await api('/enroll', { ...terms, unitAmountMinor: meteredRate + 1 })).status, 400);
  assert.equal((await api('/enroll', terms)).status, 200);
  assert.equal((await api('/enroll', terms)).status, 200);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: merchant.id } })).subscriptionId, null);
  assert.equal(merchant.storeDomain,null);
  const independent=await db.user.create({data:{email:crypto.randomUUID()+'@example.invalid',
    passwordHash:'fixture',emailVerifiedAt:new Date(),planType:'none'}});
  await db.$transaction(tx=>recordAccountTermsAcceptance(tx,independent.id,
    {accepted:true,version:CURRENT_TERMS.version,documentHash:CURRENT_TERMS.documentHash},'authenticated_account'));
  const independentKey=await issueApiKeyForUser(db,independent.id,{kind:'dashboard'});
  const enrollUsd=()=>localFetch(origin+'/billing/metered/enroll',{method:'POST',
    headers:{...headers,authorization:'Bearer '+independentKey},
    body:JSON.stringify({consent:true,currency:'USD',unitAmountMinor:17})});
  delete process.env.DRAPIXAI_METERED_USD_UNIT_MINOR;
  assert.equal((await enrollUsd()).status,400);
  process.env.DRAPIXAI_METERED_USD_UNIT_MINOR='17';
  assert.equal((await enrollUsd()).status,200);
  const usd=await db.developerAccount.findUniqueOrThrow({where:{userId:independent.id},include:{user:true}});
  assert.deepEqual([usd.user.planType,usd.user.storeDomain,usd.currency,usd.unitMinor],['api_metered',null,'USD',17]);
  assert.equal((await api('/enroll',{consent:true,currency:'USD',unitAmountMinor:17})).status,409);
  console.log('PASS Independent INR and USD enrollment without a store binds the configured gross rate and currency');
  await db.user.update({where:{id:merchant.id},data:{merchantMfaEnabled:true}});
  await db.developerAccount.update({where:{userId:merchant.id},data:{approvedLimitMinor:1600,
    mandateValidUntil:new Date(Date.now()+86400000)}});
  process.env.DRAPIXAI_POSTPAID_CEILINGS_INR_MINOR='800,1600,2400,3200';
  const manual = await db.apiKey.create({data:{userId:merchant.id,kind:'manual',fundingMode:'postpaid',
    keyHash:crypto.randomBytes(32).toString('hex'),domainWhitelist:'server.invalid',serviceQuality:'standard',
    scopes:'api:token:issue,api:usage,api:tryon',monthlyLimitMinor:1600}});
  process.env.DRAPIXAI_STOREFRONT_TOKEN_SECRET = crypto.randomBytes(48).toString('hex');
  const token = issuePublicApiToken({ apiKeyId: manual.id, userId: merchant.id, productIds: ['fixture-top'],
    environment: 'sandbox', scopes: ['api:tryon','api:usage'] });
  const logicalKey = crypto.randomUUID();
  const appHeaders = { authorization: 'Bearer ' + token, 'idempotency-key': logicalKey };
  const cache = new URL(process.env.REDIS_URL!);
  assert.equal(cache.hostname,'127.0.0.1');
  assert.equal(cache.pathname,'/15');
  const {createClient}=await import('redis');
  const {acknowledgeTryOnWorkersIdle,redisRunId}=await import('../lib/tryon-concurrency');
  const control=createClient({url:cache.href,socket:{reconnectStrategy:false}});
  await control.connect();
  try {
    process.env.DRAPIXAI_TRYON_ADMISSION_EPOCH=crypto.randomUUID();
    process.env.DRAPIXAI_FIFO_QUEUE='1';
    await acknowledgeTryOnWorkersIdle(control,await redisRunId(control),'synthetic-loopback');
    const queueNonce=crypto.randomBytes(32).toString('hex');
    const heartbeat=(demo:boolean,cancel=false, productId='fixture-top')=>localFetch(origin+(demo?'/public/demo/queue':'/v1/queue'),{
      method:'POST',headers:{'content-type':'application/json',...(demo?{'x-drapixai-eligibility':'adult'}:appHeaders)},
      body:JSON.stringify({queueNonce,productId,cancel}),
    });
    assert.equal((await heartbeat(false,false,'another-product')).status,403);
    const first=await heartbeat(false);
    assert.equal(first.status,200,await first.clone().text());
    assert.equal((await first.json() as {position:number}).position,1);
    const second=await heartbeat(true);
    assert.equal(second.status,200,await second.clone().text());
    assert.equal((await second.json() as {position:number}).position,2);
    assert.equal((await heartbeat(false,true)).status,204);
    assert.equal((await heartbeat(false,true)).status,204);
    assert.equal((await heartbeat(false)).status,410);
    assert.equal((await (await heartbeat(true)).json() as {ready:boolean}).ready,true);
    assert.equal((await heartbeat(true,true)).status,204);
    assert.equal((await heartbeat(true)).status,410);
    console.log('PASS API and demo share order without sharing tickets, reject wrong products and deny cancelled polls');
  } finally {
    delete process.env.DRAPIXAI_FIFO_QUEUE;
    delete process.env.DRAPIXAI_TRYON_ADMISSION_EPOCH;
    await control.quit();
  }
  const usage = async () => {
    const res = await localFetch(origin + '/v1/usage', { headers: appHeaders });
    assert.equal(res.status, 200);
    return res.json() as Promise<{ spent_minor:number;reserved_minor:number;remaining_budget_minor:number }>;
  };
  const invalid = await localFetch(origin + '/v1/tryons', { method: 'POST', headers: { ...appHeaders, 'idempotency-key': 'short' } });
  assert.equal(invalid.status, 400, await invalid.text());
  assert.equal((await usage()).spent_minor, 0);
  // Settle a synthetic publishable result using the same transaction and public receipt as the GPU path.
  const receipt = await db.apiIdempotencyRecord.create({ data: { userId: merchant.id, apiKeyId: manual.id,
    route: PUBLIC_TRYON_ROUTE, keyHash: crypto.createHash('sha256').update(logicalKey).digest('hex'),
    expiresAt: new Date(Date.now() + 86400000) } });
  for (const eligibility of ['', 'minor', 'guardian-approved']) {
    const denied = await localFetch(origin + '/v1/tryons', {method:'POST',headers:{...appHeaders,
      'idempotency-key': crypto.randomUUID(), 'x-drapixai-eligibility': eligibility}});
    assert.equal(denied.status,403);
  }
  console.log('PASS Missing, minor and unsupported guardian declarations fail before API intake');
  const admitted = await reserveTryOnUsage(db, merchant.id, manual.id, crypto.randomUUID(), 'tryon', new Date(), true);
  assert.ok(admitted.ok);
  await markUsageDispatched(db, admitted.ticket);
  const proof = crypto.randomBytes(32).toString('hex');
  const delivery = await commitTryOnResultUsage(db, admitted.ticket, { requestId: admitted.ticket.requestId, userId: merchant.id,
    apiKeyId: manual.id, productId: 'fixture-top', engine: 'fixture', status: 'generated' },
    (tx, result) => completePublicTryOn(tx, receipt, result), proof);
  const confirm = (proof: string) => localFetch(origin + '/v1/tryons/' + delivery.id + '/confirm', {
    method: 'POST', headers: { ...appHeaders, 'content-type': 'application/json' }, body: JSON.stringify({ proof }),
  });
  assert.equal((await confirm('0'.repeat(64))).status, 404);
  assert.equal((await usage()).spent_minor, 0);
  const confirmations = await Promise.all([confirm(proof), confirm(proof)]);
  assert.deepEqual(confirmations.map(response => response.status), [204, 204]);
  const duplicate = await localFetch(origin + '/v1/tryons', { method: 'POST', headers: appHeaders });
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json() as any).error.code, 'IDEMPOTENT_RESPONSE_NOT_RETAINED');
  const summary = await usage();
  assert.equal(summary.spent_minor, meteredRate);
  assert.equal(summary.reserved_minor,0);
  assert.equal(summary.remaining_budget_minor,1600-meteredRate);
  const current = await (await api('')).json() as any;
  assert.equal(current.current.amountMinor, meteredRate);
  assert.equal(current.current.units,1);
  assert.equal(current.bills.length, 0);
  console.log('PASS dashboard opt-in without subscription; REST validation failure is free and same-key HTTP replay leaves the bill at INR 8');

  const shop = await db.user.create({ data: { email:'receipt-shop@example.invalid', passwordHash:'fixture',
    emailVerifiedAt:new Date(), planType:'starter', subscriptionStatus:'active', subscriptionProvider:'stripe',
    subscriptionCurrentPeriodEndsAt:new Date(Date.now()+86400000) } });
  await db.$transaction(tx => recordAccountTermsAcceptance(tx, shop.id,
    { accepted:true, version:CURRENT_TERMS.version, documentHash:CURRENT_TERMS.documentHash },'authenticated_account'));
  await issueApiKeyForUser(db,shop.id,{kind:'manual',domainWhitelist:'shop.example.invalid'});
  const sdkKey = await db.apiKey.findFirstOrThrow({where:{userId:shop.id,kind:'manual'}});
  const shopper = (product:string) => issueGenericStorefrontToken({userId:shop.id, apiKeyId:sdkKey.id,
    channel:'mobile',appId:'com.example.store',productIds:[product]});
  const sdkHold = await reserveTryOnUsage(db,shop.id,sdkKey.id,crypto.randomUUID());
  assert.ok(sdkHold.ok);
  await markUsageDispatched(db,sdkHold.ticket);
  const challenge = crypto.randomBytes(32).toString('hex');
  const digest = crypto.createHash('sha256').update('synthetic preview').digest('hex');
  const sdkResult = await commitTryOnResultUsage(db,sdkHold.ticket,{userId:shop.id,apiKeyId:sdkKey.id,
    requestId:sdkHold.ticket.requestId,engine:'fixture',productId:'tee',status:'generated'},undefined,deliveryDigest(challenge,digest));
  const sendProof = (product:string,appId:string) => localFetch(origin+'/sdk/delivery',{method:'POST',
    headers:{authorization:'Bearer '+shopper(product),'x-drapixai-app-id':appId,'content-type':'application/json'},
    body:JSON.stringify({resultId:sdkResult.id,proof:deliveryDigest(challenge,digest)})});
  assert.equal((await sendProof('tee','other.app')).status,403);
  assert.equal((await sendProof('dress','com.example.store')).status,404);
  assert.equal(await db.billingUsagePeriod.count({where:{apiKeyId:sdkKey.id}}),0);
  for (let i=0;i<2;i++) assert.equal((await sendProof('tee','com.example.store')).status,204);
  assert.equal((await db.billingUsagePeriod.findFirstOrThrow({where:{apiKeyId:sdkKey.id}})).renderCount,1);
  console.log('PASS mobile receipt rejects other apps and products, accepts refreshed product token and charges once');

  const old = await db.apiUsageBill.create({ data: { userId: merchant.id, periodStart: new Date('2025-10-31T18:30Z'),
    periodEnd: new Date('2025-11-30T18:30Z'), units: 4, amountMinor: 3200 } });
  await issueMonthlyApiBills(db);
  const statement = await (await api('')).json() as any;
  assert.equal(statement.bills[0].id, old.id);
  assert.equal(statement.bills[0].amountMinor, 3200);
  assert.equal((await api('/pay', { billId: crypto.randomUUID() })).status, 404);
  const priorFetch = globalThis.fetch;
  const payment = { id: 'pay_MeteredFixture', entity: 'payment', currency: 'INR', amount: 3200, amount_refunded: 0,
    captured: true, status: 'captured', method: 'upi', created_at: Math.floor(Date.now() / 1000) };
  const link = { reference_id: old.id, currency: 'INR', amount: 3200, notes: { drapixai_bill: old.id },
    short_url: 'https://rzp.io/i/test', status: 'created' };
  let links = 0;
  globalThis.fetch = async (url, opts) => {
    if (String(url) === 'https://api.razorpay.com/v1/payment_links?reference_id=' + old.id)
      return Response.json({ payment_links: links ? [link] : [] });
    if (String(url) === 'https://api.razorpay.com/v1/payment_links' && opts?.method === 'POST') {
      const data = JSON.parse(String(opts.body));
      assert.equal(data.amount, 3200);
      assert.equal(data.reference_id, old.id);
      links++;
      return Response.json(link);
    }
    if (String(url) === 'https://api.razorpay.com/v1/payments/' + payment.id) return Response.json(payment);
    throw Error('Unexpected metered provider request');
  };
  try {
    for (let i = 0; i < 2; i++) assert.equal((await api('/pay', { billId: old.id })).status, 200);
    assert.equal(links, 1);
    const event = JSON.stringify({ event: 'payment_link.paid', entity: 'event', created_at: payment.created_at,
      account_id: process.env.DRAPIXAI_RAZORPAY_ACCOUNT_ID, payload: { payment_link: { entity: { ...link, amount_paid: 3200, status: 'paid' } }, payment: { entity: payment } } });
    const hookHeaders = { 'content-type': 'application/json', 'x-razorpay-event-id': crypto.randomUUID(),
      'x-razorpay-signature': crypto.createHmac('sha256', process.env.DRAPIXAI_RAZORPAY_WEBHOOK_SECRET!).update(event).digest('hex') };
    for (let i = 0; i < 2; i++) assert.equal((await localFetch(origin + '/billing/webhooks/razorpay',
      { method: 'POST', headers: hookHeaders, body: event })).status, 200);
    assert.ok((await db.apiUsageBill.findUniqueOrThrow({ where: { id: old.id } })).paidAt);
    assert.equal((await api('/pay', { billId: old.id })).status, 404);
    console.log('PASS issued monthly usage bill, reusable one-time checkout and duplicate signed payment notification');
  } finally {
    globalThis.fetch = priorFetch;
    delete process.env.DRAPIXAI_METERED_API_ENABLED;
  }
}
