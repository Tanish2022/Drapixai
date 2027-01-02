import assert from 'assert';
import fs from 'fs';
import { tmpdir } from 'node:os';
import { createHmac } from 'node:crypto';
import type { Request, Response } from 'express';
import path from 'path';
import {
  assertStripeEnvironment,
  getBillingRedirectUrls,
  getBillingStatePriority,
  getPlanForStripePrice,
  getStripeClient,
  getStripeInvoiceSubscriptionId,
  getStripeRequestIdempotencyKey,
  getStripeSubscriptionSnapshot,
  hashBillingIdempotencyKey,
  normalizeBillingIdempotencyKey,
  resetStripeClientForTests,
  verifyStripeWebhook,
} from '../lib/billing';
import { getPlanAccessContext, normalizeSelectedPlan, PUBLIC_PLAN_KEYS, inferenceQuality, releasedQuality } from '../lib/plans';
import { allocate, creditValue, remainingDeliveries } from '../lib/subscription-credits';
import { getUsagePeriodBounds } from '../lib/usage';
import { registrationClosed } from '../lib/edge-control';
import { isTryOnIntakeEnabled } from '../lib/tryon-intake';
import { enrollmentAllowed, productionBillingErrors } from '../lib/billing-enrollment';
import { loadExternalSecrets } from '../lib/external-secrets';
import { assertRazorpayEnvironment, getRazorpayOffers, razorpayMode, razorpayEnrollmentEnabled, verifyRazorpayWebhook,
  razorpayCreditOrder, sandboxCommerceEnabled } from '../lib/razorpay';
import { acceptsTrial, resolveTrial, PUBLIC_TRIAL_PLAN } from '../lib/trial-terms';

const trialEnd = new Date('2026-01-11T00:00:00Z');
const trial = {planType: 'trial', trialExpiresAt: trialEnd};
assert.equal(getPlanAccessContext({...trial, at: new Date('2026-01-01T00:00:00Z')}).trialDaysLeft, 10);
assert.equal(getPlanAccessContext({...trial, at: trialEnd}).active, false);
assert.equal(getPlanAccessContext({planType: 'trial'}).active, false);
assert.equal(getPlanAccessContext({planType: 'trial', trialExpiresAt: 'invalid'}).active, false);

process.env.NODE_ENV = 'test';
process.env.DRAPIXAI_STRIPE_BILLING_ENABLED = '1';
process.env.DRAPIXAI_STRIPE_LIVE_MODE = '0';
process.env.DRAPIXAI_STRIPE_SECRET_KEY = `sk_test_${'a'.repeat(48)}`;
process.env.DRAPIXAI_STRIPE_WEBHOOK_SECRET = `whsec_${'b'.repeat(48)}`;
process.env.DRAPIXAI_STRIPE_PRICE_STARTER = 'price_starterSecure';
process.env.DRAPIXAI_STRIPE_PRICE_GROWTH = 'price_growthSecure';
delete process.env.DRAPIXAI_STRIPE_PRICE_PRO;
process.env.DRAPIXAI_STRIPE_CURRENCY = 'usd';
process.env.DRAPIXAI_WEB_BASE_URL = 'https://dashboard.drapixai.example/base';
resetStripeClientForTests();

const checks: string[] = [];
const check = (name: string, callback: () => void) => {
  callback();
  checks.push(name);
};

check('A subscription admits only its current, released quality', () => {
  const paid = {planType:'starter',subscriptionProvider:'razorpay',subscriptionStatus:'active',
    subscriptionCurrentPeriodEndsAt:new Date(2000),at:new Date(1000)};
  assert.equal(getPlanAccessContext({...paid,subscriptionQuality:'standard'}).active,true);
  assert.equal(getPlanAccessContext({...paid,subscriptionQuality:'hd'}).blockedReason,'QUALITY_UNAVAILABLE');
  assert.equal(getPlanAccessContext({...paid,subscriptionQuality:'standard',at:new Date(2000)}).active,false);
  assert.equal(inferenceQuality(undefined, 'standard', 'upper'), 'standard');
  assert.equal(inferenceQuality('standard', 'hd', 'upper'), null);
  for (const family of ['upper','lower','full']) {
    assert.equal(releasedQuality('hd',family), false);
    assert.equal(inferenceQuality('hd','hd',family), null);
    for (const bad of ['hd',null,'',true,['standard','hd']]) {
      assert.equal(inferenceQuality(bad,'standard',family),null);
    }
  }
});

check('Top-ups need 80 whole credits and HD draws exactly two or none', () => {
  for (const n of [79,80.5,NaN]) assert.throws(()=>creditValue(n,'standard'));
  assert.equal(creditValue(80,'standard').deliveries,80);
  assert.deepEqual(creditValue(81,'hd'),{deliveries:40,remainder:1});
  assert.equal(remainingDeliveries(1,'hd'),0);
  assert.equal(remainingDeliveries(3,'hd'),1);
  assert.equal(remainingDeliveries(3,'standard'),3);
  const lots=['z','a'].map(packRef=>({packRef,remaining:1,expiresAt:new Date(1)}));
  assert.deepEqual(allocate(lots,'hd',new Date(2),true),[{packRef:'z',credits:1},{packRef:'a',credits:1}]);
  assert.equal(allocate(lots.slice(0,1),'hd',new Date(2),false),null);
  assert.deepEqual(allocate(lots,'standard',new Date(0),true),[]);
});

check('live enrollment needs explicit approval and cannot override sandbox or staging', () => {
  const live = { DRAPIXAI_API_ENVIRONMENT: 'live' };
  assert(!enrollmentAllowed('live', live));
  assert(!enrollmentAllowed('test', live));
  for (const flag of ['0', 'true', 'yes', ' 1']) {
    assert(!enrollmentAllowed('live', { ...live, DRAPIXAI_PUBLIC_ENROLLMENT_ENABLED: flag }));
  }
  const enabled = { ...live, DRAPIXAI_PUBLIC_ENROLLMENT_ENABLED: '1' };
  assert(enrollmentAllowed('live', enabled));
  assert(!enrollmentAllowed('live', { ...enabled, DRAPIXAI_NEON_INTEGRATION: '1' }));
  assert(!enrollmentAllowed('live', { ...enabled, DRAPIXAI_REQUIRE_NEON_STAGING: '1' }));
  assert(!enrollmentAllowed('live', { ...enabled, DRAPIXAI_API_ENVIRONMENT: 'sandbox' }));
  assert(enrollmentAllowed('test', { DRAPIXAI_API_ENVIRONMENT: 'sandbox' }));
});

check('a hot waitlist rollback closes signup, intake and checkout while authenticated webhooks continue', () => {
  const previous = process.env;
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'edge-control-'));
  const mode = path.join(dir, 'mode');
  const discovery = require('../../../web/app/lib/discovery-policy.cjs');
  try {
    process.env = { NODE_ENV:'production', DRAPIXAI_EDGE_CONTROL_DIR: dir,
      DRAPIXAI_PUBLIC_INDEXING:'1', NEXT_PUBLIC_WEB_BASE_URL:'https://drapixai.com',
      DRAPIXAI_API_ENVIRONMENT:'live', DRAPIXAI_PUBLIC_REGISTRATION_ENABLED:'1',
      DRAPIXAI_TRYON_INTAKE_ENABLED:'1', DRAPIXAI_PUBLIC_ENROLLMENT_ENABLED:'1',
      DRAPIXAI_RAZORPAY_BILLING_ENABLED:'1', DRAPIXAI_RAZORPAY_KEY_ID:'rzp_live_SyntheticOnly',
      DRAPIXAI_RAZORPAY_WEBHOOK_SECRET: path.basename(dir) };
    const raw = Buffer.from('{"event":"invoice.paid"}');
    const sig = createHmac('sha256', path.basename(dir)).update(raw).digest('hex');
    for (const state of [null, 'normal\n', 'waitlist\n', 'invalid', '']) {
      if (state !== null) {
        fs.writeFileSync(mode + '.new', state);
        fs.renameSync(mode + '.new', mode);
      }
      const open = state === 'normal\n';
      assert.equal(registrationClosed(), !open);
      assert.equal(isTryOnIntakeEnabled(), open);
      assert.equal(razorpayEnrollmentEnabled(), open);
      assert.equal(discovery.waitlistActive(), !open);
      assert.equal(discovery.publicIndexingEnabled(), open);
      assert(verifyRazorpayWebhook(raw, sig));
      assert(!verifyRazorpayWebhook(Buffer.concat([raw, Buffer.from(' ')]), sig));
    }
  } finally {
    process.env = previous;
    fs.rmSync(dir, { recursive:true, force:true });
  }
});

check('Razorpay mode matches the configured key and closed live offers cannot collect', () => {
  const env = process.env;
  try {
    process.env = { DRAPIXAI_API_ENVIRONMENT: 'live', DRAPIXAI_RAZORPAY_BILLING_ENABLED: '1',
      DRAPIXAI_RAZORPAY_KEY_ID: 'rzp_live_SyntheticOnly' };
    assert.equal(razorpayMode(), 'live');
    assert(!razorpayEnrollmentEnabled());
    assert.deepEqual(getRazorpayOffers(), []);
    process.env.DRAPIXAI_PUBLIC_ENROLLMENT_ENABLED = '1';
    assert(razorpayEnrollmentEnabled());
    process.env.DRAPIXAI_API_ENVIRONMENT = 'sandbox';
    assert.throws(razorpayMode);
    process.env.DRAPIXAI_RAZORPAY_KEY_ID = 'rzp_test_SyntheticOnly';
    assert.equal(razorpayMode(), 'test');
    process.env.DRAPIXAI_API_ENVIRONMENT = 'live';
    assert.throws(razorpayMode);
  } finally { process.env = env; }
});

check('trial consent binds all public terms even when the USD fee equals the legacy fee', () => {
  const env = process.env;
  try {
    process.env = {};
    const legacy = resolveTrial('INR', 'test');
    assert.equal(legacy.trialAmountMinor, 100);
    assert.equal(legacy.trialQuota, 120);
    assert(acceptsTrial({ consent: true, trialDays: 10, trialAmountMinor: 100 }, legacy));
    assert.throws(() => resolveTrial('INR', 'live'));
    process.env.DRAPIXAI_TRIAL_VERSION = 'public-v1';
    for (const currency of ['INR', 'USD'] as const) {
      const offer = resolveTrial(currency, 'test');
      assert.deepEqual(offer, { trialVersion: 'public-v1', trialAmountMinor: currency === 'INR' ? 1000 : 100,
        trialDays: 10, trialQuota: 50, trialQuality: 'standard', reminderHours: 48, pauseAtQuota: true });
      const consent = { ...offer, consent: true };
      assert(acceptsTrial(consent, offer));
      assert(!acceptsTrial({ ...legacy, consent: true }, offer));
      for (const key of Object.keys(consent)) assert(!acceptsTrial({ ...consent, [key]: undefined }, offer));
      assert(!acceptsTrial({ ...consent, trialQuota: 120 }, offer));
    }
    process.env.DRAPIXAI_TRIAL_VERSION = 'unknown';
    assert.throws(() => resolveTrial('INR', 'test'), /TRIAL_VERSION_INVALID/);
  } finally { process.env = env; }
});

check('trial limits and expiry follow the assigned agreement independently of new offers', () => {
  const at = new Date('2026-01-01T00:00:00Z');
  const user = { ...trial, createdAt: at, planType: PUBLIC_TRIAL_PLAN, at };
  const access = getPlanAccessContext(user);
  assert.equal(access.trialDaysLeft, 10);
  assert.equal(access.quality, 'standard');
  assert.equal(access.quota, 50);
  assert.equal(getPlanAccessContext({ ...trial, at }).quota, 120);
  assert.equal(getPlanAccessContext({ ...user, at: trialEnd }).active, false);
  assert.deepEqual(getUsagePeriodBounds(user, at), { periodStart: at, periodEnd: trialEnd, source: 'trial' });
});

check('Starter and Growth are the self-service plans and need only their own Stripe prices', () => {
  assert.deepEqual(PUBLIC_PLAN_KEYS, ['starter', 'growth']);
  for (const plan of PUBLIC_PLAN_KEYS) assert.equal(normalizeSelectedPlan(plan), plan);
  for (const plan of ['pro', 'Pro', 'unknown']) assert.equal(normalizeSelectedPlan(plan), null);
  assert.doesNotThrow(() => assertStripeEnvironment());
  assert.equal(getPlanForStripePrice('price_starterSecure'), 'starter');
  assert.equal(getPlanForStripePrice('price_growthSecure'), 'growth');
  assert.equal(getPlanForStripePrice('price_proSecure'), null);
  assert.equal(getPlanForStripePrice('price_unknown'), null);
});

check('a configured historical Pro price must be valid and distinct from current prices', () => {
  for (const invalidPrice of ['invalid', 'price_growthSecure']) {
    process.env.DRAPIXAI_STRIPE_PRICE_PRO = invalidPrice;
    assert.throws(() => assertStripeEnvironment());
  }
  process.env.DRAPIXAI_STRIPE_PRICE_PRO = 'price_proSecure';
  assert.doesNotThrow(() => assertStripeEnvironment());
});

check('checkout and portal redirects are server-owned HTTPS URLs', () => {
  const urls = getBillingRedirectUrls();
  assert.equal(urls.successUrl, 'https://dashboard.drapixai.example/subscription?billing=success');
  assert.equal(urls.cancelUrl, 'https://dashboard.drapixai.example/subscription?billing=canceled');
  assert.equal(urls.portalReturnUrl, 'https://dashboard.drapixai.example/subscription');
});

check('idempotency keys are constrained and irreversibly hashed', () => {
  const key = 'checkout-test-1234567890';
  assert.equal(normalizeBillingIdempotencyKey(key), key);
  assert.equal(normalizeBillingIdempotencyKey('short'), null);
  assert.equal(normalizeBillingIdempotencyKey('invalid key with spaces'), null);
  const digest = hashBillingIdempotencyKey(key);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.equal(getStripeRequestIdempotencyKey(42, digest), `drapixai-checkout-42-${digest}`);
});

const eventPayload = JSON.stringify({
  id: 'evt_secure_billing_test',
  object: 'event',
  api_version: '2026-07-29.dahlia',
  created: Math.floor(Date.now() / 1000),
  data: { object: { id: 'sub_secure_test' } },
  livemode: false,
  pending_webhooks: 1,
  request: null,
  type: 'customer.subscription.updated',
});

check('valid Stripe signature authenticates the untouched raw body', () => {
  const signature = getStripeClient().webhooks.generateTestHeaderString({
    payload: eventPayload,
    secret: process.env.DRAPIXAI_STRIPE_WEBHOOK_SECRET!,
  });
  const event = verifyStripeWebhook(Buffer.from(eventPayload), signature);
  assert.equal(event.id, 'evt_secure_billing_test');
  assert.equal(event.livemode, false);
});

check('modified webhook body is rejected', () => {
  const signature = getStripeClient().webhooks.generateTestHeaderString({
    payload: eventPayload,
    secret: process.env.DRAPIXAI_STRIPE_WEBHOOK_SECRET!,
  });
  assert.throws(() => verifyStripeWebhook(Buffer.from(`${eventPayload} `), signature));
});

check('stale webhook timestamp is rejected', () => {
  const signature = getStripeClient().webhooks.generateTestHeaderString({
    payload: eventPayload,
    secret: process.env.DRAPIXAI_STRIPE_WEBHOOK_SECRET!,
    timestamp: Math.floor(Date.now() / 1000) - 301,
  });
  assert.throws(() => verifyStripeWebhook(Buffer.from(eventPayload), signature));
});

check('subscription snapshot maps provider price and preserves period boundary', () => {
  const periodEnd = Math.floor(Date.now() / 1000) + 3600;
  const snapshot = getStripeSubscriptionSnapshot({
    id: 'sub_secure_test',
    customer: 'cus_secure_test',
    status: 'active',
    metadata: { drapixai_user_id: '42', plan: 'starter' },
    items: {
      data: [{ price: { id: 'price_proSecure' }, current_period_end: periodEnd }],
    },
  });
  assert.equal(snapshot.customerId, 'cus_secure_test');
  assert.equal(snapshot.subscriptionId, 'sub_secure_test');
  assert.equal(snapshot.plan, 'pro');
  assert.equal(snapshot.metadataUserId, 42);
  assert.equal(snapshot.currentPeriodEndsAt?.getTime(), periodEnd * 1000);
});

check('invoice subscription lookup supports the current nested Stripe shape', () => {
  assert.equal(getStripeInvoiceSubscriptionId({
    parent: { subscription_details: { subscription: { id: 'sub_nested' } } },
  }), 'sub_nested');
});

check('unconfigured prices and unsupported subscription items cannot grant a metadata-selected plan', () => {
  const subscription = {
    id: 'sub_price_boundary', customer: 'cus_price_boundary', status: 'active',
    metadata: { drapixai_user_id: '42', plan: 'pro' },
    items: { data: [{ price: { id: 'price_unknown' }, quantity: 1, current_period_end: 2_000_000_000 }] },
  };
  assert.equal(getStripeSubscriptionSnapshot(subscription).plan, null);
  subscription.items.data[0].price.id = 'price_starterSecure';
  assert.equal(getStripeSubscriptionSnapshot(subscription).plan, 'starter');
  assert.equal(getStripeSubscriptionSnapshot({ ...subscription, items: { data: [] } }).plan, null);
  assert.equal(getStripeSubscriptionSnapshot({ ...subscription, items: { data: [
    subscription.items.data[0], subscription.items.data[0],
  ] } }).plan, null);
  assert.equal(getStripeSubscriptionSnapshot({ ...subscription, items: { data: [
    { ...subscription.items.data[0], quantity: 2 },
  ] } }).plan, null);
});

check('Stripe access requires a recognized active status and a valid period boundary', () => {
  for (const status of [null, '', 'unknown_state', 'past_due', 'canceled']) {
    assert.equal(getPlanAccessContext({ planType: 'pro', subscriptionProvider: 'stripe',
      subscriptionStatus: status, subscriptionCurrentPeriodEndsAt: new Date(Date.now() + 3600000) }).active, false);
  }
  for (const end of [null, '', 'invalid']) {
    assert.equal(getPlanAccessContext({ planType: 'pro', subscriptionProvider: 'stripe',
      subscriptionStatus: 'active', subscriptionCurrentPeriodEndsAt: end }).active, false);
  }
});

check('paid quota period follows the exact monthly provider boundary', () => {
  const period = getUsagePeriodBounds({
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    planType: 'growth',
    subscriptionProvider: 'stripe',
    subscriptionCurrentPeriodEndsAt: new Date('2026-03-31T18:30:00.000Z'),
  }, new Date('2026-03-10T00:00:00.000Z'));
  assert.equal(period.source, 'subscription');
  assert.equal(period.periodStart.toISOString(), '2026-02-28T18:30:00.000Z');
  assert.equal(period.periodEnd.toISOString(), '2026-03-31T18:30:00.000Z');
});

check('stale Stripe entitlement fails closed after the renewal grace window', () => {
  const access = getPlanAccessContext({
    planType: 'pro',
    subscriptionStatus: 'active',
    subscriptionProvider: 'stripe',
    subscriptionCurrentPeriodEndsAt: '2026-08-01T00:00:00.000Z',
    at: '2026-08-01T00:15:00.000Z',
  });
  assert.equal(access.active, false);
  assert.equal(access.blockedReason, 'SUBSCRIPTION_PERIOD_EXPIRED');
});

check('same-second state ordering favors conservative billing outcomes', () => {
  assert(getBillingStatePriority('canceled') > getBillingStatePriority('past_due'));
  assert(getBillingStatePriority('past_due') > getBillingStatePriority('active'));
});

const repositoryRoot = path.resolve(__dirname, '../../../..');
const read = (relative: string) => fs.readFileSync(path.join(repositoryRoot, relative), 'utf8');

check('webhook raw body is mounted before global JSON parsing', () => {
  const server = read('apps/api/src/server.ts');
  const rawMount = server.indexOf("app.use('/billing/webhooks/stripe', express.raw");
  const jsonMount = server.indexOf("app.use(express.json({ limit: '512kb' }))");
  assert(rawMount >= 0 && jsonMount > rawMount);
});

check('billing endpoints require dashboard proxy, dashboard key, and distributed limits', () => {
  const route = read('apps/api/src/routes/billing.ts');
  assert(route.includes('router.use(requireDashboardProxy)'));
  assert(route.includes("activeKey.kind !== 'dashboard'"));
  assert(route.includes('createRateLimitMiddleware('));
  assert(!route.includes('checkout.sessions.create'));
  const razorpay = read('apps/api/src/routes/razorpay.ts');
  assert(razorpay.includes('BILLING_OFFER_CHANGED'));
  assert(razorpay.includes('BILLING_CHECKOUT_IN_PROGRESS'));
});

check('webhook replay claim and mode separation are durable contracts', () => {
  const route = read('apps/api/src/routes/billing.ts');
  const schema = read('apps/api/prisma/schema.prisma');
  assert(route.includes('claimWebhookEvent(event, payloadDigest)'));
  assert(route.includes('existing.payloadDigest !== payloadDigest'));
  assert(route.includes('event.livemode !== isStripeLiveMode()'));
  assert(route.includes("status: 'processed'"));
  assert(route.includes('subscriptionEventPriority: { lte: eventPriority }'));
  assert(schema.includes('model BillingWebhookEvent'));
  assert(schema.includes('id                String    @id'));
});

check('checkout cannot activate access and webhooks own entitlement changes', () => {
  const route = read('apps/api/src/routes/billing.ts');
  const checkoutStart = route.indexOf('const applyCheckoutCompleted');
  const subscriptionStart = route.indexOf('const applySubscriptionEvent');
  const checkoutBlock = route.slice(checkoutStart, route.indexOf('const applyInvoiceEvent'));
  assert(!checkoutBlock.includes('planType:'));
  assert(subscriptionStart >= 0);
  assert(route.includes('planType: active ? snapshot.plan'));
  assert(route.includes('subscriptions.retrieve(subscriptionId)'));
  assert(route.includes("status: 'ignored_historical_invoice'"));
  assert(route.includes("status: 'ignored_non_subscription_invoice'"));
  assert(route.includes("throw new Error('BILLING_CUSTOMER_MISMATCH')"));
});

check('dashboard proxy forwards idempotency only to allowlisted billing actions', () => {
  const proxy = read('apps/web/app/api/dashboard/proxy/[...path]/route.ts');
  assert(proxy.includes("new Set(['checkout', 'portal'])"));
  assert(proxy.includes("headers.set('Idempotency-Key', idempotencyKey)"));
});

// Run only the startup checks and the disabled checkout handler. No HTTP
// listener, database, payment SDK call or real provider credential is needed.
async function verifyProviderStartup() {
  const original = process.env;
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'billing-config-'));
  const file = path.join(dir, 'fixture.json');
  const base = Object.fromEntries([
    'JWT_SECRET', 'DRAPIXAI_AUTH_SYNC_TOKEN', 'DRAPIXAI_DASHBOARD_PROXY_TOKEN', 'DRAPIXAI_AI_SERVICE_TOKEN',
    'DRAPIXAI_ADMIN_TOKEN', 'DRAPIXAI_ADMIN_TOTP_SECRET', 'DRAPIXAI_STOREFRONT_TOKEN_SECRET',
    'DRAPIXAI_AUDIT_LOG_SECRET', 'DRAPIXAI_WEBHOOK_ENCRYPTION_KEY', 'DRAPIXAI_METRICS_TOKEN', 'SMTP_PASS',
  ].map(name => [name, 'fixture-' + name]));
  base.DATABASE_URL = 'postgresql://fixture@127.0.0.1:1/disabled';
  base.REDIS_URL = 'redis://127.0.0.1:1';
  const razorpay = {
    DRAPIXAI_RAZORPAY_KEY_ID: 'rzp_live_SyntheticOnly',
    DRAPIXAI_RAZORPAY_KEY_SECRET: 'synthetic-key',
    DRAPIXAI_RAZORPAY_WEBHOOK_SECRET: 'synthetic-webhook',
    DRAPIXAI_RAZORPAY_ACCOUNT_ID: 'acc_SyntheticOnly',
  };
  const live = {
    NODE_ENV: 'production', DRAPIXAI_API_ENVIRONMENT: 'live',
    DRAPIXAI_SECRETS_PROVIDER: 'mounted-file', DRAPIXAI_MOUNTED_SECRET_FILE: file,
    DRAPIXAI_RAZORPAY_BILLING_ENABLED: '1', DRAPIXAI_STRIPE_BILLING_ENABLED: '0', DRAPIXAI_STRIPE_LIVE_MODE: '0',
  };
  const load = async (env: NodeJS.ProcessEnv, secrets: Record<string, string>) => {
    process.env = { ...env };
    fs.writeFileSync(file, JSON.stringify({ ...base, ...secrets }), { mode: 0o600 });
    await loadExternalSecrets();
  };
  try {
    await load(live, razorpay);
    check('live Razorpay-only startup accepts mounted credentials without any Stripe secrets or prices', () => {
      assert.deepStrictEqual(productionBillingErrors(process.env), []);
      assert.strictEqual(process.env.DRAPIXAI_STRIPE_SECRET_KEY, undefined);
      assertStripeEnvironment();
      assertRazorpayEnvironment();
      assert.deepStrictEqual(getRazorpayOffers(), []);
      assert.equal(sandboxCommerceEnabled(),false);
    });
    const { default: router } = await import('../routes/billing');
    const checkout = router.stack.find(layer => layer.route?.path === '/checkout')?.route?.stack[0];
    assert(checkout);
    let status = 0;
    let body: unknown;
    const headers = new Map<string, string>();
    const response = {
      setHeader(name: string, value: string) { headers.set(name, value); },
      status(code: number) { status = code; return this; },
      json(value: unknown) { body = value; },
    };
    await checkout.handle({} as Request, response as unknown as Response, () => assert.fail('Unexpected checkout fallthrough'));
    check('disabled Stripe checkout returns a non-cacheable 503 before accessing billing data', () => {
      assert.strictEqual(status, 503);
      assert.deepStrictEqual(body, { error: 'BILLING_UNAVAILABLE' });
      assert.strictEqual(headers.get('Cache-Control'), 'no-store');
    });
    for (const name of Object.keys(razorpay)) {
      const partial: Record<string, string> = { ...razorpay };
      delete partial[name];
      await assert.rejects(load(live, partial), { message: 'MANAGED_SECRET_SET_INCOMPLETE:' + name });
      checks.push('managed Razorpay requires ' + name);
    }
    await load({ ...live, DRAPIXAI_RAZORPAY_BILLING_ENABLED: '0' }, {});
    check('live startup rejects both providers disabled', () => {
      assert.deepStrictEqual(productionBillingErrors(process.env),
        ['DRAPIXAI_RAZORPAY_BILLING_ENABLED|DRAPIXAI_STRIPE_BILLING_ENABLED']);
    });
    const stripeOnly = { ...live, DRAPIXAI_RAZORPAY_BILLING_ENABLED: '0', DRAPIXAI_STRIPE_BILLING_ENABLED: '1' };
    await assert.rejects(load(stripeOnly, {}), { message:
      'MANAGED_SECRET_SET_INCOMPLETE:DRAPIXAI_STRIPE_SECRET_KEY,DRAPIXAI_STRIPE_WEBHOOK_SECRET' });
    checks.push('Stripe-only requires both managed Stripe secrets and no Razorpay credentials');
    check('Stripe requires live mode and exact usd currency even when Razorpay is enabled', () => {
      for (const flag of ['0', '1']) {
        const env = { ...stripeOnly, DRAPIXAI_RAZORPAY_BILLING_ENABLED: flag, DRAPIXAI_STRIPE_CURRENCY: 'usd' };
        assert.deepStrictEqual(productionBillingErrors(env), ['DRAPIXAI_STRIPE_LIVE_MODE']);
        env.DRAPIXAI_STRIPE_LIVE_MODE = '1';
        assert.deepStrictEqual(productionBillingErrors(env), []);
        for (const currency of ['inr', 'USD', '']) {
          assert.deepStrictEqual(productionBillingErrors({ ...env, DRAPIXAI_STRIPE_CURRENCY: currency }), ['DRAPIXAI_STRIPE_CURRENCY']);
        }
      }
    });
    await load({ ...live, DRAPIXAI_API_ENVIRONMENT: 'sandbox', DRAPIXAI_RAZORPAY_TOTAL_COUNT: '12',
      DRAPIXAI_RAZORPAY_PLAN_STARTER_INR: 'plan_StarterInr', DRAPIXAI_RAZORPAY_PLAN_STARTER_USD: 'plan_StarterUsd',
      DRAPIXAI_RAZORPAY_PLAN_GROWTH_INR: 'plan_GrowthInr', DRAPIXAI_RAZORPAY_PLAN_GROWTH_USD: 'plan_GrowthUsd',
    }, { ...razorpay, DRAPIXAI_RAZORPAY_KEY_ID: 'rzp_test_SyntheticOnly' });
    check('Razorpay-only sandbox offers both currencies and validates untouched webhook bytes', () => {
      process.env.DRAPIXAI_RAZORPAY_HD_PLAN_STARTER_USD = 'plan_ClosedHd';
      process.env.DRAPIXAI_RAZORPAY_HD_AMOUNT_STARTER_USD = '7000';
      assertRazorpayEnvironment();
      const offers = getRazorpayOffers();
      assert(offers.every(o=>o.quality==='standard'));
      assert.deepStrictEqual(offers.map(o => o.plan + '/' + o.currency).sort(),
        ['growth/INR', 'growth/USD', 'starter/INR', 'starter/USD']);
      const raw = Buffer.from('{"event":"invoice.paid"}');
      const signature = createHmac('sha256', razorpay.DRAPIXAI_RAZORPAY_WEBHOOK_SECRET).update(raw).digest('hex');
      assert(verifyRazorpayWebhook(raw, signature));
      assert(!verifyRazorpayWebhook(Buffer.concat([raw, Buffer.from(' ')]), signature));
    });
    const previousFetch = globalThis.fetch;
    try {
      const terms = {id:'local-order',currency:'USD',amountMinor:8000};
      let currency = 'INR';
      globalThis.fetch = async () => Response.json({entity:'order',id:'order_Local',status:'paid',amount:8000,
        amount_paid:8000,amount_due:0,currency,receipt:terms.id,notes:{drapixai_pack:terms.id}});
      await assert.rejects(razorpayCreditOrder(terms,'order_Local'), /ORDER_MISMATCH/);
      currency='USD';
      assert.equal(await razorpayCreditOrder(terms,'order_Local'),'order_Local');
      await assert.rejects(razorpayCreditOrder({...terms,id:'different-order'},'order_Local'), /ORDER_MISMATCH/);
      checks.push('USD top-up settlement requires the recorded order, currency and paid amount');
    } finally { globalThis.fetch = previousFetch; }
  } finally {
    process.env = original;
    if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmdirSync(dir);
  }
}

verifyProviderStartup().then(() => {
  console.log(`Billing security tests passed (${checks.length}):`);
  for (const name of checks) console.log(`- ${name}`);
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
