import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { issueApiKeyForUser, issuePublicApiToken } from '../lib/api-key-auth';
import { CURRENT_TERMS, recordAccountTermsAcceptance } from '../lib/account-terms';
import { completePublicTryOn, PUBLIC_TRYON_ROUTE } from '../lib/public-tryon-completion';
import { reserveTryOnUsage, markUsageDispatched, commitTryOnResultUsage } from '../lib/quota-reservations';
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
  await issueApiKeyForUser(db, merchant.id, { kind: 'manual' });
  const manual = await db.apiKey.findFirstOrThrow({ where: { userId: merchant.id, kind: 'manual' } });
  process.env.DRAPIXAI_STOREFRONT_TOKEN_SECRET = crypto.randomBytes(48).toString('hex');
  const token = issuePublicApiToken({ apiKeyId: manual.id, userId: merchant.id, productIds: ['fixture-top'],
    environment: 'sandbox', scopes: ['api:tryon','api:usage'] });
  const logicalKey = crypto.randomUUID();
  const appHeaders = { authorization: 'Bearer ' + token, 'idempotency-key': logicalKey };
  const usage = async () => {
    const res = await localFetch(origin + '/v1/usage', { headers: appHeaders });
    assert.equal(res.status, 200);
    return res.json() as Promise<{ accrued_amount_minor: number; approved_tryons: number; quota: null }>;
  };
  const invalid = await localFetch(origin + '/v1/tryons', { method: 'POST', headers: { ...appHeaders, 'idempotency-key': 'short' } });
  assert.equal(invalid.status, 400, await invalid.text());
  assert.equal((await usage()).accrued_amount_minor, 0);
  // Settle a synthetic publishable result using the same transaction and public receipt as the GPU path.
  const receipt = await db.apiIdempotencyRecord.create({ data: { userId: merchant.id, apiKeyId: manual.id,
    route: PUBLIC_TRYON_ROUTE, keyHash: crypto.createHash('sha256').update(logicalKey).digest('hex'),
    expiresAt: new Date(Date.now() + 86400000) } });
  const admitted = await reserveTryOnUsage(db, merchant.id, manual.id, crypto.randomUUID(), 'tryon', new Date(), true);
  assert.ok(admitted.ok);
  await markUsageDispatched(db, admitted.ticket);
  await commitTryOnResultUsage(db, admitted.ticket, { requestId: admitted.ticket.requestId, userId: merchant.id,
    apiKeyId: manual.id, productId: 'fixture-top', engine: 'fixture', status: 'generated' },
    (tx, result) => completePublicTryOn(tx, receipt, result));
  const duplicate = await localFetch(origin + '/v1/tryons', { method: 'POST', headers: appHeaders });
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json() as any).error.code, 'IDEMPOTENT_RESPONSE_NOT_RETAINED');
  const summary = await usage();
  assert.equal(summary.approved_tryons, 1);
  assert.equal(summary.accrued_amount_minor, meteredRate);
  assert.equal(summary.quota, null);
  const current = await (await api('')).json() as any;
  assert.equal(current.current.amountMinor, meteredRate);
  assert.equal(current.bills.length, 0);
  console.log('PASS dashboard opt-in without subscription; REST validation failure is free and same-key HTTP replay leaves the bill at INR 8');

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
