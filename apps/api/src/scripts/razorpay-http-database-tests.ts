import { claimTrialReminder, deliverTrialReminder } from '../services/trial_notifier';
import { appendSecurityAuditInTransaction } from '../lib/audit-log';
import products, { trialAmount, trialLine } from '../lib/product-catalog';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import { verifyMeteredHttp } from './metered-api-http-tests';
import { PrismaClient } from '@prisma/client';
import { CURRENT_TERMS, recordAccountTermsAcceptance } from '../lib/account-terms';
import { issueApiKeyForUser } from '../lib/api-key-auth';
import { requireDisposableDatabase } from '../lib/disposable-database';
import { getMonthlyPriceMinor, getPlanAccessContext } from '../lib/plans';

async function main() {
  const database = requireDisposableDatabase(process.env);
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.DRAPIXAI_BILLING_HTTP_FIXTURE, 'I_ACKNOWLEDGE_DISPOSABLE_BILLING_HTTP');
  const webhookSecret = crypto.randomBytes(32).toString('hex');
  const accountId = 'acc_SyntheticAccount';
  const planId = 'plan_SyntheticStarter';
  const trialAmountMinor = trialAmount('INR');
  let expectedFee = trialAmountMinor;
  const trialDays = products.trial.days;
  const monthlyAmountMinor = getMonthlyPriceMinor('starter', 'INR');
  const subscriptionId = 'sub_SyntheticTrial';
  const invoiceId = 'inv_SyntheticTrial';
  const paymentId = 'pay_SyntheticTrial';
  Object.assign(process.env, {
    DRAPIXAI_API_ENVIRONMENT: 'sandbox', DRAPIXAI_RAZORPAY_BILLING_ENABLED: '1',
    DRAPIXAI_RAZORPAY_KEY_ID: 'rzp_test_SyntheticOnly', DRAPIXAI_RAZORPAY_KEY_SECRET: crypto.randomBytes(32).toString('hex'),
    DRAPIXAI_RAZORPAY_WEBHOOK_SECRET: webhookSecret, DRAPIXAI_RAZORPAY_ACCOUNT_ID: accountId,
    DRAPIXAI_RAZORPAY_PLAN_STARTER_INR: planId,
    DRAPIXAI_RAZORPAY_TOTAL_COUNT: '12', DRAPIXAI_STRIPE_BILLING_ENABLED: '0',
  });
  const db = new PrismaClient({ datasources: { db: { url: database } } });
  const originalFetch = globalThis.fetch;
  const now = Math.floor(Date.now() / 1000);
  const catalog = { entity: 'plan', id: planId, period: 'monthly', interval: 1,
    item: { type: 'plan', name: 'Starter', active: true, amount: monthlyAmountMinor, unit_amount: monthlyAmountMinor, currency: 'INR' } };
  const subscription = {
    entity: 'subscription', id: subscriptionId, plan_id: planId, quantity: 1, total_count: 12,
    status: 'created', start_at: 0, expire_by: 0, customer_id: 'cust_Synthetic', notes: {}, payment_method: products.trial.paymentMethods.INR.includes('upi') ? 'upi' : 'card',
    current_start: null as number | null, current_end: null as number | null,
    paid_count: 0, remaining_count: 12, short_url: 'https://rzp.io/rzp/synthetic', created_at: now,
  };
  const payment = { entity: 'payment', id: paymentId, invoice_id: invoiceId, currency: 'INR',
    amount: trialAmountMinor, amount_refunded: 0, status: 'captured', captured: true, method: products.trial.paymentMethods.INR.includes('upi') ? 'upi' : 'card', created_at: now };
  const invoice = { entity: 'invoice', id: invoiceId, subscription_id: subscriptionId, payment_id: paymentId,
    amount: trialAmountMinor, amount_paid: trialAmountMinor, amount_due: 0, currency: 'INR', status: 'paid', paid_at: now,
    billing_start: null as number | null, billing_end: null as number | null, short_url: 'https://rzp.io/i/synthetic',
    line_items: [{ name: trialLine, type: 'addon', quantity: 1, amount: trialAmountMinor, currency: 'INR' }] };
  const monthlyInvoice = {...invoice, id:'inv_Monthly', payment_id:'pay_Monthly', amount:10000, amount_paid:10000,
    line_items:[{name:'Starter monthly',type:'plan',quantity:1,amount:10000,currency:'INR'}]};
  const monthlyPayment = {...payment, id:'pay_Monthly', invoice_id:'inv_Monthly', amount:10000};
  let creates = 0;
  let cancels = 0;
  let receiptAvailable = false;
  let includeMonthly = false;
  let nextSubscriptionId = subscriptionId;
  let confirmCancellation = true;
  let pauseMonthlyRead: (() => Promise<void>) | undefined;
  const unexpectedRequests: string[] = [];
  // All provider traffic stays in this process. Local HTTP still traverses Express and real SQL.
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    assert.equal(url.origin, 'https://api.razorpay.com');
    const method = options?.method || 'GET';
    const respond = (body: unknown) => Response.json(body);
    if (method === 'GET' && url.pathname === '/v1/plans/' + planId) return respond(catalog);
    if (method === 'POST' && url.pathname === '/v1/subscriptions') {
      const body = JSON.parse(String(options?.body));
      assert.equal(body.plan_id, planId);
      assert.equal(body.addons.length, 1);
      assert.equal(body.addons[0].item.amount, expectedFee);
      assert.equal(body.addons[0].item.currency, 'INR');
      assert.equal(body.total_count, 12);
      assert.equal(body.start_at - body.expire_by, trialDays * 86400);
      Object.assign(subscription, { id: nextSubscriptionId, status:'created', start_at: body.start_at, expire_by: body.expire_by, notes: body.notes });
      creates++;
      return respond(subscription);
    }
    if (method === 'GET' && url.pathname === '/v1/subscriptions/' + subscription.id) return respond(subscription);
    if (method === 'GET' && url.pathname === '/v1/invoices') {
      assert.equal(url.searchParams.get('subscription_id'), subscription.id);
      const items = receiptAvailable ? (includeMonthly ? [monthlyInvoice, invoice] : [invoice]) : [];
      return respond({ entity: 'collection', count: items.length, items });
    }
    if (method === 'GET' && url.pathname === '/v1/invoices/' + invoice.id) return respond(invoice);
    if (method === 'GET' && url.pathname === '/v1/payments/' + payment.id) return respond(payment);
    if (method === 'GET' && url.pathname === '/v1/payments/' + monthlyPayment.id) {
      const response = respond(monthlyPayment);
      const wait = pauseMonthlyRead;
      pauseMonthlyRead = undefined;
      if (wait) await wait();
      return response;
    }
    if (method === 'POST' && url.pathname === '/v1/subscriptions/' + subscription.id + '/cancel') {
      cancels++;
      if (confirmCancellation) subscription.status = 'cancelled';
      return respond(subscription);
    }
    unexpectedRequests.push(method + ' ' + url.pathname);
    throw new Error('Unexpected outbound provider operation');
  };

  let server: http.Server | undefined;
  try {
    const {assertRazorpayEnvironment} = await import('../lib/razorpay');
    const testKey = process.env.DRAPIXAI_RAZORPAY_KEY_ID;
    process.env.DRAPIXAI_API_ENVIRONMENT = 'live';
    assert.throws(assertRazorpayEnvironment, /RAZORPAY_SANDBOX_REQUIRED/);
    process.env.DRAPIXAI_API_ENVIRONMENT = 'sandbox';
    process.env.DRAPIXAI_RAZORPAY_KEY_ID = 'rzp_live_SyntheticOnly';
    assert.throws(assertRazorpayEnvironment, /RAZORPAY_SANDBOX_REQUIRED/);
    process.env.DRAPIXAI_RAZORPAY_KEY_ID = testKey;
    process.env.DRAPIXAI_RAZORPAY_AMOUNT_STARTER_INR = String(monthlyAmountMinor + 1);
    assert.throws(assertRazorpayEnvironment, /RAZORPAY_CATALOG_PRICE_MISMATCH/);
    process.env.DRAPIXAI_RAZORPAY_AMOUNT_STARTER_INR = String(monthlyAmountMinor);
    assertRazorpayEnvironment();
    delete process.env.DRAPIXAI_RAZORPAY_AMOUNT_STARTER_INR;
    assertRazorpayEnvironment();
    console.log('PASS Razorpay rejects a live API environment or live key even when test checkout is explicitly enabled');
    const { default: billing } = await import('../routes/billing');
    const { razorpayWebhookRouter } = await import('../routes/razorpay');
    const app = express();
    app.use('/billing/webhooks/razorpay', express.raw({ type: 'application/json', limit: '128kb', inflate: false }), razorpayWebhookRouter);
    app.use(express.json());
    app.use('/billing', billing);
    app.use('/v1', (await import('../routes/v1')).default);
    app.use('/public', (await import('../routes/public')).default);
    app.use('/sdk', (await import('../routes/sdk')).default);
    server = await new Promise<http.Server>((resolve, reject) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
      listener.once('error', reject);
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const origin = 'http://127.0.0.1:' + address.port;
    await verifyMeteredHttp(db, origin, originalFetch);
    const user = await db.user.create({ data: { email: 'razorpay-fixture@example.invalid', passwordHash: 'synthetic',
      planType: 'none', emailVerifiedAt: new Date() } });
    await db.$transaction(tx => recordAccountTermsAcceptance(tx, user.id, { accepted: true,
      version: CURRENT_TERMS.version, documentHash: CURRENT_TERMS.documentHash }, 'authenticated_account'));
    const key = await issueApiKeyForUser(db, user.id, {kind: 'dashboard'});
    const headers = { authorization: 'Bearer ' + key, 'x-drapixai-dashboard-proxy-token': process.env.DRAPIXAI_DASHBOARD_PROXY_TOKEN!,
      'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() };
    const request = (route: string, body?: unknown) => originalFetch(origin + '/billing/razorpay/' + route,
      { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
    const account = () => db.user.findUniqueOrThrow({ where: { id: user.id } });
    const webhook = (event: string, id = crypto.randomUUID(), signature?: string, account_id = accountId) => {
      const body = JSON.stringify({ entity: 'event', event, account_id, created_at: now,
        contains: ['subscription','payment'], payload: { subscription: { entity: subscription }, payment: { entity: payment },
          ...(event === 'refund.processed' && {refund: {entity:{id:'rfnd_Test', payment_id:monthlyPayment.id}}}) } });
      return originalFetch(origin + '/billing/webhooks/razorpay', { method: 'POST', headers: {
        'content-type': 'application/json', 'x-razorpay-event-id': id,
        'x-razorpay-signature': signature ?? crypto.createHmac('sha256', webhookSecret).update(body).digest('hex'),
      }, body });
    };
    const checked = async (result: Promise<Response>) => {
      const response = await result;
      const body = await response.text();
      assert.ok(response.ok, response.status + ' ' + body);
      return JSON.parse(body);
    };
    const checkout = { plan: 'starter', currency: 'INR', monthlyAmountMinor, trialDays, trialAmountMinor, totalCount: 12, consent: true };
    process.env.DRAPIXAI_API_ENVIRONMENT = 'live';
    process.env.DRAPIXAI_RAZORPAY_KEY_ID = 'rzp_live_SyntheticOnly';
    assert.deepEqual(await checked(request('offers')), {enabled:false, mode:'live', offers:[]});
    assert.equal((await request('checkout', checkout)).status, 503);
    assert.equal(creates, 0);
    process.env.DRAPIXAI_RAZORPAY_KEY_ID = testKey;
    process.env.DRAPIXAI_API_ENVIRONMENT = 'sandbox';
    console.log('PASS Razorpay reports live mode but refuses authenticated enrollment with the gate closed');
    const offers = await checked(request('offers'));
    assert.equal(offers.mode, 'test');
    assert.deepEqual(offers.offers.map((o: {plan: string}) => o.plan), ['starter']);
    assert.equal(offers.offers[0].trialAmountMinor, trialAmountMinor);
    assert.equal(offers.offers[0].monthlyAmountMinor, monthlyAmountMinor);
    assert.equal((await request('checkout',{...checkout,quality:'hd'})).ok,false);
    for (const invalid of [{consent:false}, {trialAmountMinor:trialAmountMinor+1}, {trialDays:trialDays+1}, {plan:'pro'}, {currency:'USD'}, {monthlyAmountMinor:12}, {totalCount:13}]) {
      assert.equal((await request('checkout', {...checkout, ...invalid})).ok, false);
    }
    catalog.item.amount += 1;
    assert.equal((await request('checkout', checkout)).ok, false);
    catalog.item.amount = monthlyAmountMinor;
    assert.equal(creates, 0);
    assert.equal(await db.billingCheckoutAttempt.count({where:{userId:user.id}}), 0);
    console.log('PASS Razorpay offers require a configured plan, currency, current price, cycle count and explicit consent');
    assert.equal((await request('checkout', checkout)).status,409);
    assert.equal(creates,0);
    await db.user.update({where:{id:user.id},data:{verifiedStoreDomain:'checkout.brand-fixture.co.in',storeVerifiedAt:new Date()}});
    const opened = await checked(request('checkout', checkout));
    assert.equal(opened.url, subscription.short_url);
    assert.equal((await checked(request('checkout', checkout))).url, opened.url);
    process.env.DRAPIXAI_TRIAL_VERSION = 'public-v1';
    const publicCheckout = { ...(await checked(request('offers'))).offers[0], mode: 'test', consent: true };
    assert.equal((await request('checkout', {...publicCheckout, mode:'live'})).status, 400);
    assert.equal(publicCheckout.trialAmountMinor, 1000);
    assert.equal(publicCheckout.trialQuota, 50);
    assert.equal((await request('checkout', checkout)).status, 400);
    assert.equal((await request('checkout', publicCheckout)).status, 409);
    delete process.env.DRAPIXAI_TRIAL_VERSION;
    console.log('PASS Changing trial terms rejects stale consent and cannot recycle a legacy hosted checkout');
    const { trialAvailable, trialIdentities, storeIdentity, mayLinkStore } = await import('../lib/store-ownership');
    assert.equal(storeIdentity('https://BUY.Brand-Fixture.co.in./'), 'brand-fixture.co.in');
    assert.notEqual(storeIdentity('brand-a.myshopify.com'), storeIdentity('brand-b.myshopify.com'));
    assert.throws(()=>storeIdentity('myshopify.com'));
    assert.throws(()=>storeIdentity('127.0.0.1'));
    const unverified = {storeVerifiedAt:null, verifiedStoreDomain:null};
    const shop = {shopDomain:'brand-a.myshopify.com',primaryDomain:'www.brand-fixture.co.in'};
    await db.$transaction(async tx => {
      assert.equal(await trialAvailable(tx,trialIdentities(unverified,[shop])),false);
      assert.equal(await trialAvailable(tx,trialIdentities(unverified,[{...shop,primaryDomain:null}])),true);
      assert.equal(await mayLinkStore(tx,user.id,['unrelated.io']),false);
    });
    const { runDatabaseTransaction } = await import('../lib/database-transaction');
    const race = (host:string) => runDatabaseTransaction(db, async tx => {
      const hashes = trialIdentities({verifiedStoreDomain:host,storeVerifiedAt:new Date()},[]);
      if (!await trialAvailable(tx,hashes)) return false;
      const account = await tx.user.create({data:{email:host+'@example.invalid',passwordHash:'synthetic',planType:'none'}});
      const record = await tx.billingCheckoutAttempt.create({data:{
        userId:account.id,plan:'starter',provider:'razorpay',status:'completed',
        idempotencyKeyHash:crypto.randomBytes(32).toString('hex'),expiresAt:new Date(),
      }});
      await tx.storeTrialClaim.create({data:{storeHash:hashes[0],attemptId:record.id}});
      return true;
    });
    assert.deepEqual((await Promise.all([race('a.parallel-test.co.uk'),race('b.parallel-test.co.uk')])).sort(),[false,true]);
    console.log('PASS Two concurrent sibling-domain claims admit exactly one attempt');
    console.log('PASS Trial requires verified ownership, blocks parent-domain and Shopify alias reuse and keeps independent shops separate');
    assert.equal(creates, 1);
    assert.equal(getPlanAccessContext(await account()).active, false);
    console.log('PASS Repeating Razorpay checkout creates one hosted subscription and grants no access on redirect');
    assert.equal((await webhook('subscription.authenticated', crypto.randomUUID(), '0'.repeat(64))).ok, false);
    assert.equal((await webhook('subscription.authenticated', crypto.randomUUID(), undefined, 'acc_OtherAccount')).ok, false);
    subscription.status = 'authenticated';
    await webhook('subscription.authenticated');
    assert.equal(getPlanAccessContext(await account()).active, false);
    receiptAvailable = true;
    payment.amount = trialAmountMinor - 1;
    await webhook('subscription.authenticated');
    assert.equal(getPlanAccessContext(await account()).active, false);
    payment.amount = trialAmountMinor;
    const grant = crypto.randomUUID();
    await checked(webhook('subscription.authenticated', grant));
    await checked(webhook('subscription.authenticated', grant));
    const trial = await account();
    assert.equal(trial.planType, 'trial');
    assert.equal(getPlanAccessContext(trial).active, true);
    assert.equal(trial.trialExpiresAt?.getTime(), subscription.start_at * 1000);
    const attempt = await db.billingCheckoutAttempt.findFirstOrThrow({where:{userId:user.id}});
    assert.equal(attempt.trialInvoiceId, invoice.id);
    assert.equal(attempt.trialPaymentId, payment.id);
    const remindAt = subscription.start_at * 1000 - 48 * 3600_000;
    assert.equal(await claimTrialReminder(db,user.id,new Date(remindAt-1)),null);
    await db.billingCheckoutAttempt.update({where:{id:attempt.id},data:{monthlyAmountMinor:monthlyAmountMinor+1}});
    await assert.rejects(claimTrialReminder(db,user.id,new Date(remindAt)),/TRIAL_CONSENT_MISMATCH/);
    await db.billingCheckoutAttempt.update({where:{id:attempt.id},data:{monthlyAmountMinor}});
    const reminderTime = new Date(remindAt);
    const sendReminder = (send:Parameters<typeof deliverTrialReminder>[3]) => deliverTrialReminder(db,user.id,reminderTime,send);
    assert.equal(await sendReminder(async()=>({sent:false,skipped:false})),false);
    await assert.rejects(sendReminder(async()=>{ throw Error('fixture failure'); }),/fixture failure/);
    assert.equal(await db.emailLog.count({where:{userId:user.id,event:'trial_reminder_claim',status:'failed'}}),2);
    let sent = 0;
    const reminders=await Promise.all([0,1].map(()=>sendReminder(async(_id,_email,_at,renewal)=>{
      assert.deepEqual(renewal,{mode:'test',quality:'standard',plan:'starter',currency:'INR',amountMinor:monthlyAmountMinor});
      sent++;
      return {sent:true,skipped:false};
    })));
    assert.equal(sent,1);
    assert.equal(reminders.filter(Boolean).length,1);
    assert.equal(await db.emailLog.count({where:{userId:user.id,event:'trial_reminder_claim',status:'sent'}}),1);
    console.log('PASS returned and thrown mail failures release the claim for one successful concurrent retry');
    assert.equal(await claimTrialReminder(db,user.id,new Date(remindAt+86400000)),null);
    console.log('PASS one 48-hour sandbox trial reminder uses the accepted plan, date and price across workers and days');
    assert.equal((await checked(request('trial-invoice'))).url, invoice.short_url);
    const outsider = await db.user.create({data:{email:'other-razorpay@example.invalid',passwordHash:'synthetic',planType:'none'}});
    await db.$transaction(tx => recordAccountTermsAcceptance(tx, outsider.id, {accepted:true, version:CURRENT_TERMS.version,
      documentHash:CURRENT_TERMS.documentHash}, 'authenticated_account'));
    const otherKey = await issueApiKeyForUser(db, outsider.id, {kind:'dashboard'});
    const otherHeaders = {...headers, authorization:'Bearer '+otherKey};
    await db.user.update({where:{id:outsider.id},data:{verifiedStoreDomain:'new.brand-fixture.co.in',storeVerifiedAt:new Date()}});
    const duplicate = await originalFetch(origin+'/billing/razorpay/checkout',{method:'POST',headers:otherHeaders,body:JSON.stringify(checkout)});
    assert.equal(duplicate.status,409);
    assert.equal((await duplicate.json() as {error:string}).error,'BILLING_TRIAL_UNAVAILABLE');
    assert.equal(creates,1);
    await db.user.update({where:{id:outsider.id},data:{verifiedStoreDomain:'another-brand.myshopify.com'}});
    console.log('PASS A second workspace using a sibling subdomain gets no second trial or provider session');
    assert.equal((await originalFetch(origin+'/billing/razorpay/trial-invoice?userId='+user.id, {headers:otherHeaders})).status,404);
    assert.equal((await originalFetch(origin+'/billing/razorpay/cancel', {method:'POST',headers:otherHeaders,
      body:JSON.stringify({confirm:true,subscriptionId})})).status,409);
    assert.equal(cancels,0);
    console.log('PASS Merchants can read their own paid trial invoice; another workspace cannot fetch it or cancel the mandate');
    console.log('PASS Only an authenticated mandate and matching captured trial payment and invoice grant the agreed trial');
    await checked(request('cancel', {confirm:true}));
    assert.equal(cancels, 1);
    assert.equal(getPlanAccessContext(await account()).active, true);
    assert.equal(getPlanAccessContext({...await account(),at:new Date(trial.trialExpiresAt!.getTime()+1000)}).active, false);
    console.log('PASS Canceling a Razorpay mandate preserves prepaid trial access only until its recorded end');

    // An expired link may still appear as created at Razorpay until cancelled.
    const expired = await db.billingCheckoutAttempt.create({data:{
      userId:outsider.id, provider:'razorpay', plan:'starter', currency:'INR', providerPlanId:planId,
      monthlyAmountMinor:10000, billingCycles:12, status:'created', providerSessionId:'sub_Abandoned',
      idempotencyKeyHash:crypto.randomBytes(32).toString('hex'), expiresAt:new Date((now-60)*1000),
      recurringStartAt:new Date((now-60+trialDays*86400)*1000),
    }});
    await db.$transaction(tx => appendSecurityAuditInTransaction(tx, {
      actorUserId: outsider.id, actorRole: 'brand_admin', action: 'billing.razorpay.trial_consent',
      targetType: 'billing_checkout', targetId: expired.id,
      metadata: { plan: expired.plan, currency: 'INR', trialAmountMinor, trialDays },
    }));
    Object.assign(subscription,{id:expired.providerSessionId,notes:{drapixai_attempt:expired.id},status:'created',
      start_at:expired.recurringStartAt!.getTime()/1000,expire_by:expired.expiresAt.getTime()/1000,customer_id:null});
    receiptAvailable = false;
    nextSubscriptionId = 'sub_Replacement';
    process.env.DRAPIXAI_TRIAL_VERSION = 'public-v1';
    expectedFee = 1000;
    const resumeWithFreshKey = () => originalFetch(origin+'/billing/razorpay/checkout', {method:'POST',
      headers:{...otherHeaders,'idempotency-key':crypto.randomUUID()},body:JSON.stringify(publicCheckout)});
    confirmCancellation = false;
    assert.equal((await resumeWithFreshKey()).ok,false);
    assert.equal(creates,1);
    confirmCancellation = true;
    await checked(resumeWithFreshKey());
    assert.equal(creates,2);
    assert.equal((await db.billingCheckoutAttempt.findUniqueOrThrow({where:{id:expired.id}})).status,'ended');
    assert.equal((await checked(resumeWithFreshKey())).reused,true);
    assert.equal(creates,2);
    console.log('PASS A fresh checkout key can recover an expired link only after its old mandate is confirmed closed');
    // The merchant can cancel after paying but before the first payment webhook arrives.
    subscription.customer_id = 'cust_Replacement';
    delete process.env.DRAPIXAI_TRIAL_VERSION;
    invoice.amount = invoice.amount_paid = invoice.line_items[0].amount = payment.amount = expectedFee;
    Object.assign(invoice, {id: 'inv_Replacement', payment_id: 'pay_Replacement', subscription_id: subscription.id});
    Object.assign(payment, {id: invoice.payment_id, invoice_id: invoice.id});
    await checked(originalFetch(origin + '/billing/razorpay/cancel', {
      method: 'POST', headers: otherHeaders, body: JSON.stringify({confirm: true}),
    }));
    const replacementUser = () => db.user.findUniqueOrThrow({where: {id: outsider.id}});
    await checked(webhook('subscription.cancelled'));
    assert.equal(getPlanAccessContext(await replacementUser()).active, false);
    receiptAvailable = true;
    const captureEvent = crypto.randomUUID();
    await checked(webhook('payment.captured', captureEvent));
    await checked(webhook('payment.captured', captureEvent));
    const prepaid = await replacementUser();
    assert.equal(prepaid.planType, 'trial_public_v1');
    assert.equal(getPlanAccessContext(prepaid).quota, 50);
    assert.equal(await claimTrialReminder(db, outsider.id, new Date(subscription.start_at * 1000 - 48 * 3600000)), null);
    console.log('PASS Captured public-v1 terms survive rollback to legacy offers without a canceled renewal reminder');
    assert.equal(await db.$transaction(tx=>mayLinkStore(tx,outsider.id,['other-shop.myshopify.com'])),false);
    assert.equal(prepaid.subscriptionStatus, 'non_renewing');
    assert.equal(prepaid.trialExpiresAt?.getTime(), subscription.start_at * 1000);
    assert.equal(getPlanAccessContext(prepaid).active, true);
    assert.equal(getPlanAccessContext({...prepaid, at: new Date(subscription.start_at * 1000)}).active, false);
    console.log('PASS A delayed captured trial invoice restores only the prepaid period after cancellation, including on replay');

    const renewing = await db.user.create({ data: { email:'renewing-public@example.invalid', passwordHash:'synthetic',
      planType:'none', verifiedStoreDomain:'renewing-brand.myshopify.com', storeVerifiedAt:new Date() } });
    await db.$transaction(tx => recordAccountTermsAcceptance(tx, renewing.id, { accepted:true,
      version:CURRENT_TERMS.version, documentHash:CURRENT_TERMS.documentHash }, 'authenticated_account'));
    const renewingKey = await issueApiKeyForUser(db, renewing.id, {kind:'dashboard'});
    const renewingHeaders = { ...headers, authorization:'Bearer ' + renewingKey, 'idempotency-key':crypto.randomUUID() };
    process.env.DRAPIXAI_TRIAL_VERSION = 'public-v1';
    nextSubscriptionId = 'sub_Renewing';
    await checked(originalFetch(origin + '/billing/razorpay/checkout', {
      method:'POST', headers:renewingHeaders, body:JSON.stringify(publicCheckout),
    }));
    Object.assign(subscription, {status:'authenticated', customer_id:'cust_Renewing'});
    Object.assign(invoice, {id:'inv_Renewing', payment_id:'pay_Renewing', subscription_id:subscription.id});
    Object.assign(payment, {id:invoice.payment_id, invoice_id:invoice.id});
    await checked(webhook('subscription.authenticated'));
    const publicReminderAt = subscription.start_at * 1000 - 48 * 3600000;
    assert.equal(await claimTrialReminder(db, renewing.id, new Date(publicReminderAt - 1)), null);
    const reminder = await claimTrialReminder(db, renewing.id, new Date(publicReminderAt));
    assert.deepEqual(reminder?.renewal, {mode:'test',quality:'standard',plan:'starter', currency:'INR', amountMinor:monthlyAmountMinor});
    // A worker died after claiming. Only one replacement can take the expired lease.
    const recoverAt = publicReminderAt + 10*60_000;
    assert.equal(await claimTrialReminder(db, renewing.id, new Date(recoverAt-1)), null);
    const retries = await Promise.all([0,1].map(()=>deliverTrialReminder(db,renewing.id,new Date(recoverAt),
      async()=>({sent:true,skipped:false}))));
    assert.equal(retries.filter(Boolean).length,1);
    assert.equal(await claimTrialReminder(db,renewing.id,new Date(recoverAt+3600_000)),null);
    console.log('PASS abandoned reminder reclaimed once at lease expiry');
    assert.equal((await checked(originalFetch(origin + '/billing/razorpay/trial-invoice', {headers:renewingHeaders}))).url, invoice.short_url);
    console.log('PASS public-v1 captures the agreed fee and claims exactly one renewal reminder at 48 hours');

    // A separate subscription retains its historical INR 100 agreement. Reconcile
    // its monthly invoice against that agreement, even after the public catalog changes.
    const earlierStart = now - (trialDays + 1) * 86400;
    invoice.amount = invoice.amount_paid = invoice.line_items[0].amount = payment.amount = trialAmountMinor;
    const firstRenewal = now - 86400;
    const later = await db.user.create({data:{email:'renewal-razorpay@example.invalid',passwordHash:'synthetic',planType:'none'}});
    const old = await db.billingCheckoutAttempt.create({data:{userId:later.id,provider:'razorpay',plan:'starter',
      providerPlanId:'plan_LegacyStarter',providerSessionId:'sub_Mature',status:'created',idempotencyKeyHash:crypto.randomBytes(32).toString('hex'),
      currency:'INR',monthlyAmountMinor:10000,billingCycles:12,createdAt:new Date((earlierStart-60)*1000),
      expiresAt:new Date(earlierStart*1000),recurringStartAt:new Date(firstRenewal*1000)}});
    await db.$transaction(tx => appendSecurityAuditInTransaction(tx, {
      actorUserId: later.id, actorRole: 'brand_admin', action: 'billing.razorpay.trial_consent',
      targetType: 'billing_checkout', targetId: old.id,
      metadata: { plan: old.plan, currency: 'INR', trialAmountMinor, trialDays },
    }));
    const laterUser = () => db.user.findUniqueOrThrow({where:{id:later.id}});
    Object.assign(subscription,{id:'sub_Mature', plan_id:'plan_LegacyStarter', customer_id:'cust_Mature', start_at:firstRenewal, expire_by:earlierStart,
      notes:{drapixai_attempt:old.id}, status:'active',paid_count:1,current_start:firstRenewal,current_end:now + 29*86400});
    Object.assign(invoice,{id:'inv_Earlier',payment_id:'pay_Earlier',subscription_id:subscription.id,paid_at:earlierStart-10});
    Object.assign(payment,{id:'pay_Earlier',invoice_id:invoice.id,created_at:earlierStart-10});
    Object.assign(monthlyInvoice,{subscription_id:subscription.id,billing_start:subscription.current_start,billing_end:subscription.current_end});
    const {getRazorpayEvidence} = await import('../lib/razorpay-evidence');
    const {fetchRazorpaySubscription} = await import('../lib/razorpay');
    const originalMethod = payment.method;
    payment.method = 'upi';
    invoice.currency = payment.currency = 'USD';
    assert.equal((await getRazorpayEvidence(await fetchRazorpaySubscription(subscription.id),{...old,currency:'USD'}, { fee: trialAmountMinor, days: trialDays, upi: false })).trial,null);
    invoice.currency = payment.currency = 'INR';
    payment.method = originalMethod;
    console.log('PASS UPI payment evidence cannot unlock a USD trial');
    await checked(webhook('subscription.activated'));
    assert.equal(getPlanAccessContext(await laterUser()).active,false);
    includeMonthly=true;
    const paidStart = subscription.current_start;
    subscription.current_start = monthlyInvoice.billing_start = now + 60;
    await checked(webhook('subscription.charged'));
    assert.equal(getPlanAccessContext(await laterUser()).active,false);
    subscription.current_start = monthlyInvoice.billing_start = paidStart;
    await checked(webhook('subscription.charged'));
    const renewed = await laterUser();
    assert.equal(renewed.planType,'starter');
    assert.equal(getPlanAccessContext(renewed).active,true);
    assert.equal(renewed.subscriptionCurrentPeriodEndsAt?.getTime(), (now + 29*86400)*1000);
    payment.amount_refunded=trialAmountMinor;
    await checked(webhook('subscription.updated'));
    assert.equal(getPlanAccessContext(await laterUser()).active,true);
    console.log('PASS Refunding an earlier trial invoice preserves a separately paid current monthly period');
    let markRead!: () => void;
    let releaseRead!: () => void;
    const capturedSnapshot = new Promise<void>(resolve => {markRead=resolve;});
    const resumeSnapshot = new Promise<void>(resolve => {releaseRead=resolve;});
    pauseMonthlyRead = async () => {markRead(); await resumeSnapshot;};
    const olderEvent = crypto.randomUUID();
    const stale = webhook('subscription.resumed',olderEvent);
    let timeout: NodeJS.Timeout | undefined;
    try {
      await Promise.race([capturedSnapshot,new Promise((_,reject) => {
        timeout=setTimeout(() => reject(Error('Older webhook never reached provider read')),3500);
      })]);
      monthlyPayment.amount_refunded=10000;
      await checked(webhook('refund.processed'));
      assert.equal(getPlanAccessContext(await laterUser()).active,false);
    } finally {
      if (timeout) clearTimeout(timeout);
      releaseRead();
    }
    assert.equal((await stale).status,503);
    assert.equal(getPlanAccessContext(await laterUser()).active,false);
    await checked(webhook('subscription.resumed',olderEvent));
    assert.equal(getPlanAccessContext(await laterUser()).active,false);
    assert.deepEqual(unexpectedRequests, []);
    console.log('PASS A monthly plan requires its own captured current invoice; a confirmed refund removes that entitlement');
    console.log('PASS A stale payment read racing a refund cannot restore access, including after redelivery');

    // A replacement payment funds the current period. Keep the refunded
    // invoice and the original checkout terms unchanged in the database.
    const boundary = now + 300;
    subscription.current_end = monthlyInvoice.billing_end = boundary;
    monthlyInvoice.id = monthlyPayment.invoice_id = 'inv_Replacement';
    monthlyPayment.id = monthlyInvoice.payment_id = 'pay_Replacement';
    monthlyPayment.amount_refunded = 0;
    await checked(webhook('subscription.charged'));
    assert.equal((await laterUser()).planType,'starter');
    await db.user.update({where:{id:later.id},data:{emailVerifiedAt:new Date()}});
    await db.$transaction(tx=>recordAccountTermsAcceptance(tx,later.id,{accepted:true,version:CURRENT_TERMS.version,
      documentHash:CURRENT_TERMS.documentHash},'authenticated_account'));
    const merchantKey = await issueApiKeyForUser(db,later.id,{kind:'dashboard'});
    const merchant = (route:string,body?:unknown) => originalFetch(origin+'/billing/razorpay/'+route,{
      method:body?'POST':'GET',headers:{...headers,authorization:'Bearer '+merchantKey},
      body:body?JSON.stringify(body):undefined,
    });
    const growth = getMonthlyPriceMinor('growth','INR');
    process.env.DRAPIXAI_RAZORPAY_PLAN_GROWTH_INR = 'plan_Growth';
    process.env.DRAPIXAI_TEST_TOPUP_UNIT_INR = '1000';
    const previousFetch = globalThis.fetch;
    let orders = 0, patches = 0;
    const packPayment = {...monthlyPayment,id:'pay_Pack',invoice_id:null,order_id:'order_Pack',amount:80000};
    const packOrder = {entity:'order',id:packPayment.order_id,amount:80000};
    globalThis.fetch = async (input,options) => {
      const path = new URL(String(input)).pathname;
      if (path === '/v1/orders' && options?.method === 'POST') {
        orders++;
        Object.assign(packOrder,JSON.parse(String(options.body)));
        return Response.json({...packOrder,status:'created',amount_paid:0,amount_due:packOrder.amount});
      }
      if (path === '/v1/orders/order_Pack') return Response.json({...packOrder,status:'paid',amount_paid:80000,amount_due:0});
      if (path === '/v1/payments/pay_Pack') return Response.json(packPayment);
      if (path === '/v1/plans/plan_Growth') return Response.json({...catalog,id:'plan_Growth',
        item:{...catalog.item,name:'Growth',amount:growth,unit_amount:growth}});
      if (path === '/v1/subscriptions/sub_Mature' && options?.method === 'PATCH') {
        const patch = JSON.parse(String(options.body));
        assert.equal(patch.schedule_change_at,'cycle_end');
        assert.equal(patch.plan_id,'plan_Growth');
        patches++;
        return Response.json({...subscription,has_scheduled_changes:true});
      }
      return previousFetch(input,options);
    };
    const quote = {credits:80,currency:'INR',amountMinor:80000,confirm:true};
    assert.equal((await merchant('top-up',{...quote,credits:79,amountMinor:79000})).status,409);
    assert.equal((await merchant('top-up',{...quote,amountMinor:1})).status,409);
    const order = await checked(merchant('top-up',quote));
    assert.equal(order.status,'created');
    assert.equal((await checked(merchant('top-up',quote))).id,order.id);
    assert.equal(orders,1);
    const payPath='pay-top-up?id='+order.id;
    assert.equal((await checked(merchant(payPath))).orderId,packPayment.order_id);
    assert.equal((await request(payPath)).ok,false);
    assert.equal((await checked(merchant('credits'))).available,0);
    const captured = Math.floor(Date.now()/1000);
    packPayment.created_at = captured;
    const eventId = crypto.randomUUID();
    const capture = (event:string,id:string) => {
      const body = JSON.stringify({entity:'event',event,account_id:accountId,created_at:captured,
        contains:['payment','order'],payload:{payment:{entity:packPayment},order:{entity:packOrder},
          ...(event==='refund.processed' && {refund:{entity:{payment_id:packPayment.id}}})}});
      return originalFetch(origin+'/billing/webhooks/razorpay',{method:'POST',body,headers:{
        'content-type':'application/json','x-razorpay-event-id':id,
        'x-razorpay-signature':crypto.createHmac('sha256',webhookSecret).update(body).digest('hex'),
      }});
    };
    packPayment.amount--;
    assert.equal((await capture('payment.captured',crypto.randomUUID())).status,503);
    assert.equal((await checked(merchant('credits'))).available,0);
    packPayment.amount++;
    await Promise.all([checked(capture('payment.captured',eventId)),checked(capture('payment.captured',eventId))]);
    await checked(capture('order.paid',crypto.randomUUID()));
    const credits = await checked(merchant('credits'));
    assert.equal(credits.available,80);
    assert.equal(credits.history.length,1);
    assert.equal(Date.parse(credits.history[0].expiresAt),captured*1000+90*86400000);
    console.log('PASS one tenant-bound order, one signed settlement across two event types, 90 days from capture');

    const change = {confirm:true,plan:'growth',quality:'standard',currency:'INR',amountMinor:growth,
      effectiveAt:new Date(boundary*1000).toISOString()};
    assert.equal((await merchant('switch',{...change,quality:'hd'})).status,409);
    assert.equal((await checked(merchant('switch',change))).status,'scheduled');
    assert.equal((await checked(merchant('switch',change))).status,'scheduled');
    assert.equal(patches,1);
    const differentRequest = await originalFetch(origin+'/billing/razorpay/switch',{
      method:'POST',headers:{...headers,authorization:'Bearer '+merchantKey,'idempotency-key':crypto.randomUUID()},
      body:JSON.stringify(change),
    });
    assert.equal(differentRequest.status,409);
    assert.equal(patches,1);
    await db.$disconnect();
    assert.equal(await db.subscriptionChange.count({where:{userId:later.id,status:'scheduled'}}),1);
    const current = await checked(merchant('credits'));
    assert.equal(current.plan,'starter');
    assert.equal(current.quality,'standard');
    assert.equal(current.change.effectiveAt,change.effectiveAt);
    assert.equal(current.periodEnd,change.effectiveAt);
    console.log('PASS persisted switch keeps current plan, price and period until paid renewal');
    const clock = Date.now;
    try {
      Date.now = () => (boundary+1)*1000;
      subscription.plan_id = 'plan_Growth';
      subscription.current_start = monthlyInvoice.billing_start = boundary;
      subscription.current_end = monthlyInvoice.billing_end = boundary+30*86400;
      assert.equal((await webhook('subscription.charged')).ok,false);
      assert.equal((await laterUser()).planType,'starter');
      monthlyInvoice.id = monthlyPayment.invoice_id = 'inv_Growth';
      monthlyPayment.id = monthlyInvoice.payment_id = 'pay_Growth';
      monthlyPayment.created_at = monthlyInvoice.paid_at = boundary;
      monthlyInvoice.amount = monthlyInvoice.amount_paid = monthlyInvoice.line_items[0].amount = monthlyPayment.amount = growth;
      await checked(webhook('subscription.charged'));
      assert.equal((await laterUser()).planType,'growth');
      assert.equal(await db.subscriptionChange.count({where:{userId:later.id,status:'applied'}}),1);
      assert.equal((await db.billingCheckoutAttempt.findUniqueOrThrow({where:{id:old.id}})).monthlyAmountMinor,10000);
    } finally { Date.now = clock; }
    console.log('PASS only a matching new paid invoice activates the scheduled plan and preserves original consent');
    const {balances}=await import('../lib/subscription-credits');
    await db.user.update({where:{id:later.id},data:{subscriptionStatus:'non_renewing'}});
    const end=subscription.current_end!*1000;
    assert.equal((await balances(db,later.id,subscription.id,new Date(end-1))).length,1);
    assert.deepEqual(await balances(db,later.id,subscription.id,new Date(end)),[]);
    await db.user.update({where:{id:later.id},data:{subscriptionStatus:'active'}});
    assert.deepEqual(await balances(db,later.id,subscription.id,new Date(end+1)),[]);
    assert.deepEqual(unexpectedRequests,[]);
    console.log('PASS cancellation forfeits packs at the paid-through boundary without resurrection');
    packPayment.amount_refunded=packPayment.amount;
    packPayment.status='refunded';
    await checked(capture('refund.processed',crypto.randomUUID()));
    await checked(capture('order.paid',crypto.randomUUID()));
    assert.equal((await checked(merchant('credits'))).available,0);
    assert.equal(await db.subscriptionCreditPack.count({where:{userId:later.id}}),1);
    assert.equal((await checked(merchant('credits'))).history[0].status,'refunded');
    console.log('PASS a refunded pack cannot be credited again by a late order event');
  } finally {
    if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server!.close(() => resolve())); }
    globalThis.fetch = originalFetch;
    await db.$disconnect();
  }
}

if (require.main === module) main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
