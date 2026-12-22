import { registerFounder, registrationOffers, syncFounder } from '../lib/founders';
import { allowsPayment } from '../lib/product-catalog';
import { acceptsTrial, PUBLIC_TRIAL_PLAN, resolveTrial, type TrialTerms } from '../lib/trial-terms';
import crypto from 'node:crypto';
import { Request, Router } from 'express';
import { BillingCheckoutAttempt, Prisma, User } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { appendSecurityAuditInTransaction } from '../lib/audit-log';
import { hashBillingIdempotencyKey, normalizeBillingIdempotencyKey } from '../lib/billing';
import { trialIdentities, trialAvailable, sameTrialStore } from '../lib/store-ownership';
import { lockBillingAccount } from '../lib/billing-lock';
import { runDatabaseTransaction } from '../lib/database-transaction';
import { getPlanAccessContext, normalizeSelectedPlan, releasedQuality } from '../lib/plans';
import { commerceRouter, reconcileCreditEvent, renewalAgreement } from '../services/subscription-commerce';
import {
  cancelRazorpaySubscription, createRazorpaySubscription, fetchRazorpayInvoice, fetchRazorpaySubscription,
  fetchRazorpayPayment, getRazorpayAccountId, getRazorpayOffers, isRazorpayBillingEnabled, verifyRazorpayPlan,
  verifyRazorpayWebhook, razorpayMode, razorpayEnrollmentEnabled, type RazorpaySubscription,
} from '../lib/razorpay';
import { recordedTrial, getRazorpayEvidence, matchesRazorpayAgreement, type RazorpayEvidence } from '../lib/razorpay-evidence';
import { lockAccountUsage } from '../lib/usage';

// Mounted inside the existing authenticated billing router, after its proxy,
// merchant terms, dashboard-key and rate-limit checks.
const router = Router();
export const razorpayWebhookRouter = Router();
type DashboardRequest = Request & { billingApiKey?: { userId: number } };
const provider = 'razorpay';
const checkoutSeconds = 15 * 60;
const terminal = new Set(['cancelled', 'completed', 'expired']);
type Offer = ReturnType<typeof getRazorpayOffers>[number];
type Receipt = { id: string; type: string; createdAt: Date; digest: string };
const sameOffer = (attempt: BillingCheckoutAttempt, offer: Offer) =>
  attempt.provider === provider && attempt.quality === offer.quality && attempt.plan === offer.plan && attempt.currency === offer.currency
  && attempt.providerPlanId === offer.planId && attempt.monthlyAmountMinor === offer.monthlyAmountMinor
  && attempt.billingCycles === offer.totalCount;

router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
router.use(commerceRouter);
router.post('/founders/register', async (req: DashboardRequest,res) => {
  const tier = normalizeSelectedPlan(req.body?.plan);
  if (!tier) return res.status(400).json({error:'INVALID_PLAN'});
  const result = await registerFounder(prisma,req.billingApiKey!.userId,tier);
  return res.status('error' in result ? result.error === 'REGISTRATION_CLOSED' ? 503 : 409 : 200).json(result);
});

router.get('/offers', async (req: DashboardRequest, res) => {
  const mode = razorpayMode();
  if (!razorpayEnrollmentEnabled()) return res.json({ enabled: false, mode, offers: [] });
  const offers = await registrationOffers(prisma,req.billingApiKey!.userId);
  await Promise.all(offers.map(verifyRazorpayPlan));
  return res.json({
    enabled: offers.length > 0, mode, offers: offers.map(offer => ({
      plan: offer.plan, quality: offer.quality, currency: offer.currency, monthlyAmountMinor: offer.monthlyAmountMinor,
      totalCount: offer.totalCount, founderPercent:offer.founderPercent, ...resolveTrial(offer.currency, mode),
    }))
  });
});

async function claimAttempt(userId: number, keyHash: string, offer: Offer, terms: TrialTerms) {
  return runDatabaseTransaction(prisma, async db => {
    await lockBillingAccount(db, userId);
    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    const shops = await db.shopifyInstallation.findMany({
      where: { userId, status: 'active', uninstalledAt: null },
      select: { shopDomain: true, primaryDomain: true }
    });
    const identities = trialIdentities(user, shops);
    if (!identities.length) return { error: 'STORE_VERIFICATION_REQUIRED' } as const;
    if (!(await registrationOffers(db,userId,identities)).some(row=>row.planId===offer.planId
      && row.plan===offer.plan && row.quality===offer.quality && row.currency===offer.currency
      && row.monthlyAmountMinor===offer.monthlyAmountMinor && row.totalCount===offer.totalCount)) {
      return {error:'BILLING_OFFER_CHANGED'} as const;
    }
    async function reuse(attempt: BillingCheckoutAttempt) {
      if (!await sameTrialStore(db, attempt.id, identities)) return { error: 'TRIAL_STORE_LOCKED' } as const;
      const consent = await recordedTrial(db, attempt);
      if ((consent.version ?? 'legacy-v1') !== terms.trialVersion || consent.fee !== terms.trialAmountMinor
        || consent.days !== terms.trialDays || consent.upi !== allowsPayment(offer.currency, 'upi')) {
        return { error: 'BILLING_OFFER_CHANGED' } as const;
      }
      return { attempt, reused: true } as const;
    }
    const existing = await db.billingCheckoutAttempt.findUnique({
      where: { userId_idempotencyKeyHash: { userId, idempotencyKeyHash: keyHash } },
    });
    if (existing && !sameOffer(existing, offer)) {
      return { error: 'BILLING_OFFER_CHANGED' } as const;
    }
    if (existing) {
      if (existing.providerSessionId && existing.status === 'created' && existing.expiresAt.getTime() > Date.now()) {
        return reuse(existing);
      }
      return { error: 'BILLING_CHECKOUT_ALREADY_STARTED' } as const;
    }
    if (user.subscriptionId || (user.planType && !['none', 'expired', 'canceled'].includes(user.planType))
      || await db.billingCheckoutAttempt.findFirst({ where: { userId, trialInvoiceId: { not: null } }, select: { id: true } })) {
      return { error: 'BILLING_TRIAL_UNAVAILABLE' } as const;
    }
    const pending = await db.billingCheckoutAttempt.findFirst({
      where: { userId, status: { in: ['creating', 'created', 'failed', 'reconcile'] } },
    });
    if (pending?.status === 'created' && pending.providerSessionId && pending.expiresAt.getTime() > Date.now()
      && sameOffer(pending, offer)) return reuse(pending);
    if (pending) return { error: 'BILLING_CHECKOUT_IN_PROGRESS' } as const;
    if (!await trialAvailable(db, identities)) return { error: 'BILLING_TRIAL_UNAVAILABLE' } as const;
    const expireBy = Math.floor(Date.now() / 1000) + checkoutSeconds;
    const attempt = await db.billingCheckoutAttempt.create({
      data: {
        userId, provider, plan: offer.plan, quality: offer.quality, idempotencyKeyHash: keyHash, providerPlanId: offer.planId,
        monthlyAmountMinor: offer.monthlyAmountMinor, billingCycles: offer.totalCount, currency: offer.currency,
        expiresAt: new Date(expireBy * 1000), recurringStartAt: new Date((expireBy + terms.trialDays * 86400) * 1000),
      }
    });
    await db.storeTrialClaim.createMany({ data: identities.map(storeHash => ({ storeHash, attemptId: attempt.id })) });
    await appendSecurityAuditInTransaction(db, {
      actorUserId: userId, actorRole: 'brand_admin', action: 'billing.razorpay.trial_consent',
      targetType: 'billing_checkout', targetId: attempt.id,
      metadata: {
        plan: offer.plan, quality: offer.quality, currency: offer.currency, monthlyAmountMinor: offer.monthlyAmountMinor,
        totalCount: offer.totalCount, ...(offer.founderPercent && {founderPercent:offer.founderPercent}), ...terms, mode: razorpayMode(),
        upi: allowsPayment(offer.currency, 'upi'), firstChargeAt: attempt.recurringStartAt!.toISOString()
      },
    });
    return { attempt, reused: false } as const;
  });
}

router.post('/checkout', async (req: DashboardRequest, res) => {
  if (!razorpayEnrollmentEnabled()) return res.status(503).json({ error: 'BILLING_UNAVAILABLE' });
  const plan = normalizeSelectedPlan(req.body?.plan);
  const quality = req.body?.quality === undefined ? 'standard' : req.body.quality;
  if (!releasedQuality(quality)) return res.status(400).json({ error: 'QUALITY_UNAVAILABLE' });
  const offer = (await registrationOffers(prisma,req.billingApiKey!.userId)).find(item => item.plan === plan && item.quality === quality && item.currency === req.body?.currency);
  const mode = razorpayMode();
  const terms = offer && resolveTrial(offer.currency, mode);
  if (!offer || !terms || offer.monthlyAmountMinor !== req.body?.monthlyAmountMinor || offer.totalCount !== req.body?.totalCount
    || (req.body?.mode ?? 'test') !== mode
    || !acceptsTrial(req.body, terms)) return res.status(400).json({ error: 'BILLING_OFFER_INVALID' });
  const key = normalizeBillingIdempotencyKey(req.headers['idempotency-key']);
  if (!key) return res.status(400).json({ error: 'IDEMPOTENCY_KEY_INVALID' });
  await verifyRazorpayPlan(offer);
  await reconcileExpiredLink(req.billingApiKey!.userId);
  const claim = await claimAttempt(req.billingApiKey!.userId, hashBillingIdempotencyKey(key), offer, terms);
  if ('error' in claim) return res.status(409).json({ error: claim.error });
  const { attempt, reused } = claim;
  let subscription: RazorpaySubscription;
  try {
    subscription = reused ? await fetchRazorpaySubscription(attempt.providerSessionId!) :
      await createRazorpaySubscription({
        offer, terms, attemptId: attempt.id, startAt: attempt.recurringStartAt!.getTime() / 1000,
        expireBy: attempt.expiresAt.getTime() / 1000
      });
    if (!matchesRazorpayAgreement(subscription, attempt) || (reused && subscription.id !== attempt.providerSessionId)) {
      throw Error('RAZORPAY_SUBSCRIPTION_MISMATCH');
    }
    if (!reused) {
      const bound = await prisma.billingCheckoutAttempt.updateMany({
        where: { id: attempt.id, provider, status: 'creating', providerSessionId: null }, data: { providerSessionId: subscription.id, status: 'created' },
      });
      if (!bound.count) return res.status(409).json({ error: 'BILLING_CHECKOUT_ALREADY_STARTED' });
    }
  } catch {
    // A timed-out POST may already have created a mandate. Never repeat it.
    if (!reused) await prisma.billingCheckoutAttempt.updateMany({
      where: { id: attempt.id, status: 'creating', providerSessionId: null }, data: { status: 'reconcile' },
    });
    return res.status(502).json({ error: 'BILLING_PROVIDER_UNAVAILABLE' });
  }
  if (subscription.status !== 'created' || !subscription.short_url) {
    return res.status(409).json({ error: 'BILLING_CHECKOUT_ALREADY_STARTED' });
  }
  return res.json({ url: subscription.short_url, reused, firstChargeAt: attempt.recurringStartAt!.toISOString() });
});

function effectiveState(user: User, attempt: BillingCheckoutAttempt, sub: RazorpaySubscription, evidence: RazorpayEvidence, consent: Awaited<ReturnType<typeof recordedTrial>>) {
  const base = {
    selectedPlan: attempt.plan, subscriptionPlan: attempt.plan, subscriptionProvider: provider, subscriptionQuality: attempt.quality,
    subscriptionId: sub.id, subscriptionCustomerId: sub.customer_id
  };
  const ended = terminal.has(sub.status);
  const mandate = sub.payment_method === 'card' || (consent.upi && sub.payment_method === 'upi' && attempt.currency === 'INR');
  const eligible = (mandate && (sub.status === 'authenticated' || sub.status === 'active')) || (ended && user.subscriptionId === sub.id);
  if (eligible && sub.customer_id && (attempt.trialInvoiceId || evidence.trial) && evidence.renewal && sub.paid_count > 0) {
    return {
      ...base, planType: attempt.plan, subscriptionStatus: ended ? 'non_renewing' : 'active',
      subscriptionCurrentPeriodStartsAt: evidence.renewal.start, subscriptionCurrentPeriodEndsAt: evidence.renewal.end
    };
  }
  // A capture can arrive after a cancellation, before the first entitlement binds the user.
  const canceledBoundMandate = sub.status === 'cancelled' && mandate && attempt.providerSessionId === sub.id;
  if ((eligible || canceledBoundMandate) && sub.customer_id && evidence.trial && attempt.recurringStartAt! > new Date()) {
    return {
      ...base, subscriptionQuality: 'standard', planType: consent.version === 'public-v1' ? PUBLIC_TRIAL_PLAN : 'trial', subscriptionStatus: ended ? 'non_renewing' : 'trialing',
      trialExpiresAt: attempt.recurringStartAt, subscriptionCurrentPeriodStartsAt: evidence.trial.paidAt,
      subscriptionCurrentPeriodEndsAt: attempt.recurringStartAt
    };
  }
  return {
    ...base, planType: 'none', subscriptionStatus: ended ? 'canceled' : 'pending',
    subscriptionCurrentPeriodStartsAt: null, subscriptionCurrentPeriodEndsAt: null
  };
}

async function recordReceipt(db: Prisma.TransactionClient, receipt: Receipt, result: string, userId?: number) {
  await db.billingWebhookEvent.create({
    data: {
      id: receipt.id, type: receipt.type, livemode: razorpayMode() === 'live', status: 'processed',
      payloadDigest: receipt.digest, providerCreatedAt: receipt.createdAt, processedAt: new Date()
    }
  });
  await appendSecurityAuditInTransaction(db, {
    actorUserId: userId, actorRole: 'billing_provider', action: 'billing.razorpay.webhook',
    targetType: 'billing_event', targetId: receipt.id, metadata: { event: receipt.type, result }
  });
}

async function synchronize(attempt: BillingCheckoutAttempt, sub: RazorpaySubscription, source: Receipt | 'reconcile') {
  const { agreement, change } = await renewalAgreement(prisma, attempt, sub);
  if ((attempt.providerSessionId && attempt.providerSessionId !== sub.id) || !matchesRazorpayAgreement(sub, agreement, !!change)) {
    throw Error('RAZORPAY_AGREEMENT_MISMATCH');
  }
  const consent = await recordedTrial(prisma, attempt);
  const evidence = await getRazorpayEvidence(sub, agreement, consent);
  if (change && agreement.providerPlanId === change.providerPlanId && change.status !== 'applied'
    && (!evidence.renewal || evidence.renewal.start < change.effectiveAt || evidence.renewal.invoiceId === attempt.renewalInvoiceId
      || evidence.renewal.paymentId === attempt.renewalPaymentId || evidence.renewal.paidAt < change.effectiveAt
      || sub.current_start !== evidence.renewal.start.getTime()/1000 || sub.current_end !== evidence.renewal.end.getTime()/1000)) {
    throw Error('RAZORPAY_SWITCH_PAYMENT_PENDING');
  }
  // Captures, subscription state and invoices can become visible at different
  // times. Ask for redelivery until a new payment can be verified.
  if (typeof source !== 'string' && (sub.status === 'authenticated' || sub.status === 'active')) {
    if (!evidence.trial && !attempt.trialInvoiceId && source.type !== 'refund.processed') {
      throw Error('RAZORPAY_TRIAL_INVOICE_PENDING');
    }
    if (source.type === 'subscription.charged' && sub.paid_count > 0 && sub.current_start && sub.current_end
      && sub.current_start <= Date.now() / 1000 && sub.current_end > Date.now() / 1000 && !evidence.renewal) {
      throw Error('RAZORPAY_RENEWAL_INVOICE_PENDING');
    }
  }
  return runDatabaseTransaction(prisma, async db => {
    await lockBillingAccount(db, attempt.userId);
    const fresh = await db.billingCheckoutAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
    if (fresh.syncRevision !== attempt.syncRevision) throw Error('RAZORPAY_STATE_CHANGED');
    const user = await db.user.findUniqueOrThrow({ where: { id: attempt.userId } });
    if ((user.subscriptionId && (user.subscriptionId !== sub.id || user.subscriptionProvider !== provider))
      || (user.subscriptionCustomerId && sub.customer_id && user.subscriptionCustomerId !== sub.customer_id)) {
      throw Error('RAZORPAY_ACCOUNT_MISMATCH');
    }
    // Only a subscription created by this attempt can be bound, including
    // recovery after a provider POST succeeded but its HTTP response was lost.
    const ended = terminal.has(sub.status);
    if (fresh.status === 'ended' && !ended) throw Error('RAZORPAY_TERMINAL_MISMATCH');
    let accessUntil: Date | null = null;
    let renewalAccepted = true;
    if (evidence.trial || user.subscriptionId === sub.id) {
      await lockAccountUsage(db, user.id);
      const matchedChange = change?.providerPlanId === agreement.providerPlanId ? change : undefined;
      renewalAccepted = await syncFounder(db,user.id,agreement.plan,sub.id,attempt.recurringStartAt!,ended,evidence,matchedChange);
      const state = effectiveState(user, agreement, sub,
        renewalAccepted ? evidence : {...evidence,renewal:null}, consent);
      if (matchedChange && matchedChange.status !== 'applied') {
        if (!renewalAccepted || state.planType !== matchedChange.plan || !evidence.renewal) {
          throw Error('RAZORPAY_SWITCH_PAYMENT_PENDING');
        }
        const applied = await db.subscriptionChange.updateMany({ where: { id: matchedChange.id, status: { in: ['scheduled','submitting','reconcile'] } },
          data: { status: 'applied' } });
        if (!applied.count) throw Error('RAZORPAY_STATE_CHANGED');
      }
      await db.user.update({ where: { id: user.id }, data: state });
      accessUntil = state.subscriptionCurrentPeriodEndsAt;
    }
    await db.billingCheckoutAttempt.update({
      where: { id: attempt.id }, data: {
        syncRevision: { increment: 1 },
        providerSessionId: sub.id, status: ended ? 'ended' : !renewalAccepted ? 'reconcile'
          : (evidence.trial || fresh.trialInvoiceId) ? 'completed' : 'created',
        ...(evidence.trial && { trialInvoiceId: evidence.trial.invoiceId, trialPaymentId: evidence.trial.paymentId }),
        ...(evidence.renewal && { renewalInvoiceId: evidence.renewal.invoiceId, renewalPaymentId: evidence.renewal.paymentId }),
      }
    });
    if (typeof source !== 'string') await recordReceipt(db, source,
      renewalAccepted ? sub.status : 'founder_renewal_reconciliation_required', user.id);
    else await appendSecurityAuditInTransaction(db, {
      actorUserId: user.id, actorRole: 'brand_admin', action: 'billing.razorpay.' + source,
      targetType: 'billing_checkout', targetId: attempt.id
    });
    return accessUntil;
  });
}

router.post('/cancel', async (req: DashboardRequest, res) => {
  if (!isRazorpayBillingEnabled()) return res.status(503).json({ error: 'BILLING_UNAVAILABLE' });
  if (req.body?.confirm !== true) return res.status(400).json({ error: 'BILLING_CONFIRMATION_REQUIRED' });
  const userId = req.billingApiKey!.userId;
  const attempt = await prisma.billingCheckoutAttempt.findFirst({
    where: { provider, userId, providerSessionId: { not: null } }, orderBy: { createdAt: 'desc' },
  });
  if (!attempt?.providerSessionId) return res.status(409).json({ error: 'BILLING_SUBSCRIPTION_UNAVAILABLE' });
  try {
    const before = await fetchRazorpaySubscription(attempt.providerSessionId);
    if (before.id !== attempt.providerSessionId) throw Error('RAZORPAY_BINDING_INVALID');
    const sub = terminal.has(before.status) ? before : await cancelRazorpaySubscription(before.id, false);
    if (sub.id !== attempt.providerSessionId || !terminal.has(sub.status)) throw Error('RAZORPAY_CANCEL_UNCONFIRMED');
    // Stopping the bound mandate must still work if its price changed or the
    // invoice API is offline. Keep only the entitlement already verified.
    const accessUntil = await runDatabaseTransaction(prisma, async db => {
      await lockBillingAccount(db, userId);
      const user = await db.user.findUniqueOrThrow({where:{id:userId}});
      let until: Date | null = null;
      await db.founderAward.updateMany({where:{userId,subscriptionId:null,forfeitedAt:null},
        data:{forfeitedAt:new Date()}});
      if (user.subscriptionProvider === provider && user.subscriptionId === sub.id) {
        await lockAccountUsage(db,userId);
        await syncFounder(db,userId,attempt.plan,sub.id,attempt.recurringStartAt!,true,{trial:null,renewal:null});
        until = getPlanAccessContext(user).active ? user.subscriptionCurrentPeriodEndsAt : null;
        await db.user.update({where:{id:userId},data:{subscriptionStatus:until?'non_renewing':'canceled'}});
      }
      await db.billingCheckoutAttempt.update({where:{id:attempt.id},data:{status:'ended',syncRevision:{increment:1}}});
      await appendSecurityAuditInTransaction(db,{actorUserId:userId,actorRole:'brand_admin',action:'billing.razorpay.cancel',
        targetType:'billing_checkout',targetId:attempt.id});
      return until;
    });
    return res.json({ canceled: true, accessUntil });
  } catch { return res.status(502).json({ error: 'BILLING_CANCELLATION_UNCONFIRMED' }); }
});

async function reconcileExpiredLink(userId: number) {
  const attempt = await prisma.billingCheckoutAttempt.findFirst({
    where: {
      userId, provider, status: 'created', expiresAt: { lte: new Date() }, providerSessionId: { not: null },
    }
  });
  if (!attempt?.providerSessionId) return;
  const sub = await fetchRazorpaySubscription(attempt.providerSessionId);
  if (!matchesRazorpayAgreement(sub, attempt) || sub.id !== attempt.providerSessionId) throw Error('RAZORPAY_BINDING_INVALID');
  // An approval can race expiration. A fetched terminal state is authoritative;
  // if still created, confirm revocation before offering another mandate.
  const confirmed = sub.status === 'created' ? await cancelRazorpaySubscription(sub.id, false) : sub;
  if (sub.status === 'created' && !terminal.has(confirmed.status)) throw Error('RAZORPAY_CANCEL_UNCONFIRMED');
  await synchronize(attempt, confirmed, 'reconcile');
}

router.get('/trial-invoice', async (req: DashboardRequest, res) => {
  if (!isRazorpayBillingEnabled()) return res.status(503).json({ error: 'BILLING_UNAVAILABLE' });
  const attempt = await prisma.billingCheckoutAttempt.findFirst({
    where: {
      userId: req.billingApiKey!.userId, provider, trialInvoiceId: { not: null }, trialPaymentId: { not: null },
    }
  });
  if (!attempt?.trialInvoiceId || !attempt.providerSessionId) return res.status(404).json({ error: 'BILLING_INVOICE_UNAVAILABLE' });
  const { fee } = await recordedTrial(prisma, attempt);
  const invoice = await fetchRazorpayInvoice(attempt.trialInvoiceId);
  if (!invoice.short_url || invoice.status !== 'paid' || invoice.subscription_id !== attempt.providerSessionId
    || invoice.payment_id !== attempt.trialPaymentId || invoice.currency !== attempt.currency || invoice.amount_paid !== fee || invoice.amount !== fee) {
    return res.status(404).json({ error: 'BILLING_INVOICE_UNAVAILABLE' });
  }
  return res.json({ url: invoice.short_url });
});

const subscriptionEvents = new Set(['subscription.authenticated', 'subscription.activated', 'subscription.charged',
  'subscription.pending', 'subscription.halted', 'subscription.paused', 'subscription.resumed', 'subscription.cancelled',
  'subscription.completed', 'subscription.updated']);
const safeId = (id: unknown, prefix: string): id is string => typeof id === 'string' && id.startsWith(prefix)
  && /^[A-Za-z0-9_]{5,100}$/.test(id);

razorpayWebhookRouter.post('/', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isRazorpayBillingEnabled()) return res.status(503).json({ error: 'BILLING_UNAVAILABLE' });
  const raw = req.body;
  if (!Buffer.isBuffer(raw) || !verifyRazorpayWebhook(raw, String(req.get('x-razorpay-signature') || ''))) {
    return res.status(400).json({ error: 'RAZORPAY_SIGNATURE_INVALID' });
  }
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ error: 'RAZORPAY_EVENT_INVALID' }); }
  const eventId = req.get('x-razorpay-event-id');
  if (body?.entity !== 'event' || body.account_id !== getRazorpayAccountId() || !eventId || !/^[A-Za-z0-9_-]{6,128}$/.test(eventId)
    || typeof body.event !== 'string' || !/^[a-z_.]{3,80}$/.test(body.event)
    || !Number.isSafeInteger(body.created_at) || body.created_at <= 0 || body.created_at > Date.now() / 1000 + 300) {
    return res.status(400).json({ error: 'RAZORPAY_EVENT_INVALID' });
  }
  const receipt = {
    id: 'razorpay:' + eventId, type: body.event as string, createdAt: new Date(body.created_at * 1000),
    digest: crypto.createHash('sha256').update(raw).digest('hex')
  };
  const duplicate = async () => {
    const known = await prisma.billingWebhookEvent.findUnique({ where: { id: receipt.id } });
    if (known && (known.payloadDigest !== receipt.digest || known.livemode !== (razorpayMode() === 'live'))) res.status(409).json({ error: 'RAZORPAY_EVENT_CONFLICT' });
    else if (!known && !await prisma.billingWebhookEvent.findFirst({
      where: { id: { startsWith: 'razorpay:' }, payloadDigest: receipt.digest }, select: { id: true },
    })) return false;
    else res.json({ received: true, duplicate: true });
    return true;
  };
  try {
    if (await duplicate()) return;
    if (await reconcileCreditEvent(prisma, body, receipt, recordReceipt)) return res.json({ received: true });
    if (receipt.type === 'payment_link.paid' && body.payload?.payment_link?.entity?.notes?.drapixai_bill) {
      const link = body.payload.payment_link.entity;
      const bill = await prisma.apiUsageBill.findUniqueOrThrow({ where: { id: link.notes.drapixai_bill } });
      const payment = await fetchRazorpayPayment(body.payload.payment.entity.id);
      if (!bill.issuedAt || link.reference_id !== bill.id || link.status !== 'paid' || link.currency !== bill.currency
        || link.amount_paid !== bill.amountMinor || link.amount !== bill.amountMinor
        || payment.walletCustomer !== undefined || !payment.captured || payment.status !== 'captured'
        || payment.amount_refunded !== 0 || payment.currency !== bill.currency || payment.amount !== bill.amountMinor) {
        throw Error('METERED_PAYMENT_MISMATCH');
      }
      await runDatabaseTransaction(prisma, async db => {
        await lockAccountUsage(db,bill.userId);
        const updated = await db.apiUsageBill.updateMany({ where: { id: bill.id, paymentId: null },
          data: { paidAt: receipt.createdAt, paymentId: payment.id, refundedMinor: payment.amount_refunded } });
        if (!updated.count && (await db.apiUsageBill.findUniqueOrThrow({ where: { id: bill.id } })).paymentId !== payment.id) {
          throw Error('METERED_PAYMENT_CONFLICT');
        }
        await recordReceipt(db, receipt, 'metered_payment', bill.userId);
      });
      return res.json({ received: true });
    }
    if (receipt.type === 'refund.processed') {
      const paymentId = body.payload?.refund?.entity?.payment_id;
      const bill = safeId(paymentId, 'pay_') && await prisma.apiUsageBill.findUnique({ where: { paymentId } });
      if (bill) {
        const payment = await fetchRazorpayPayment(paymentId);
        if (payment.currency !== bill.currency || payment.amount !== bill.amountMinor) throw Error('METERED_REFUND_MISMATCH');
        await runDatabaseTransaction(prisma, async db => {
          await lockAccountUsage(db,bill.userId);
          await db.apiUsageBill.updateMany({ where: { id: bill.id, refundedMinor: { lt: payment.amount_refunded } },
            data: { refundedMinor: payment.amount_refunded } });
          await recordReceipt(db, receipt, 'metered_refund', bill.userId);
        });
        return res.json({ received: true });
      }
    }
    let subId: unknown;
    let attempt: BillingCheckoutAttempt | null = null;
    if (subscriptionEvents.has(receipt.type)) {
      const entity = body.payload?.subscription?.entity;
      subId = entity?.id;
      if (!safeId(subId, 'sub_')) return res.status(400).json({ error: 'RAZORPAY_EVENT_INVALID' });
      const ownedAttempt = entity?.notes?.drapixai_attempt;
      if (typeof ownedAttempt === 'string' && /^[a-f0-9-]{36}$/i.test(ownedAttempt)) {
        attempt = await prisma.billingCheckoutAttempt.findFirst({ where: { id: ownedAttempt, provider } });
      }
    } else if (receipt.type === 'payment.captured') {
      const invoiceId = body.payload?.payment?.entity?.invoice_id;
      if (safeId(invoiceId, 'inv_')) subId = (await fetchRazorpayInvoice(invoiceId)).subscription_id;
    } else if (receipt.type === 'refund.processed') {
      const paymentId = body.payload?.refund?.entity?.payment_id;
      if (safeId(paymentId, 'pay_')) attempt = await prisma.billingCheckoutAttempt.findFirst({
        where: { provider, OR: [{ trialPaymentId: paymentId }, { renewalPaymentId: paymentId }] },
      });
      subId = attempt?.providerSessionId;
    }
    if (!attempt && safeId(subId, 'sub_')) attempt = await prisma.billingCheckoutAttempt.findFirst({ where: { provider, providerSessionId: subId } });
    if (attempt && safeId(subId, 'sub_')) {
      const sub = await fetchRazorpaySubscription(subId);
      if (sub.id !== subId) throw Error('RAZORPAY_BINDING_INVALID');
      await synchronize(attempt, sub, receipt);
    } else {
      await runDatabaseTransaction(prisma, db => recordReceipt(db, receipt, 'ignored'));
    }
    return res.json({ received: true });
  } catch {
    if (await duplicate()) return;
    return res.status(503).json({ error: 'RAZORPAY_EVENT_RETRY' });
  }
});

export default router;
