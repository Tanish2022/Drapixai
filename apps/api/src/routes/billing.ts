import crypto from 'crypto';
import { Prisma, type User } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { Request, Response, Router } from 'express';
import Stripe from 'stripe';
import { appendSecurityAudit, appendSecurityAuditInTransaction } from '../lib/audit-log';
import { runDatabaseTransaction } from '../lib/database-transaction';
import { lockBillingAccount } from '../lib/billing-lock';
import razorpayRoutes from './razorpay';
import meteredRoutes from './metered-api';
import { resolveActiveApiKey } from '../lib/api-key-auth';
import {
  BILLING_EVENT_CLAIM_TIMEOUT_MS,
  getBillingRedirectUrls,
  getBillingStatePriority,
  getStripeClient,
  getStripeInvoiceSubscriptionId,
  getStripeSubscriptionSnapshot,
  isStripeBillingEnabled,
  isStripeLiveMode,
  stripeObjectId,
  verifyStripeWebhook,
} from '../lib/billing';
import { requireDashboardProxy } from '../lib/dashboard-proxy-auth';
import { normalizeRecordedBillingPlan } from '../lib/plans';
import { createRateLimitMiddleware } from '../lib/rate-limit';
import { formatLogError } from '../lib/security';
import { lockAccountUsage } from '../lib/usage';

const router = Router();
export const stripeWebhookRouter = Router();

type BillingRequest = Request & {
  billingApiKey?: {
    id: number;
    userId: number;
    kind: string;
  };
};

const requestId = (req: Request) => {
  const supplied = String(req.headers['x-request-id'] || '').trim();
  return /^[A-Za-z0-9._:-]{8,128}$/.test(supplied) ? supplied : crypto.randomUUID();
};

const billingDisabled = (res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(503).json({ error: 'BILLING_UNAVAILABLE' });
};

const resolveBillingKey = async (req: BillingRequest, res: Response, next: () => void) => {
  const activeKey = await resolveActiveApiKey(prisma, req.headers.authorization);
  if (!activeKey) return res.status(401).json({ error: 'INVALID_API_KEY' });
  if (activeKey.kind !== 'dashboard') return res.status(403).json({ error: 'DASHBOARD_KEY_REQUIRED' });
  req.billingApiKey = activeKey;
  return next();
};

router.use(requireDashboardProxy);
router.use(resolveBillingKey);
router.use(createRateLimitMiddleware(
  20,
  15 * 60 * 1000,
  (req: BillingRequest) => `billing:${req.billingApiKey?.userId || 'unknown'}:${req.path}`,
));

router.use('/razorpay', razorpayRoutes);
router.use('/metered', meteredRoutes);

// Retain historical reconciliation and account servicing. All new enrollment
// goes through the authenticated Razorpay router, including in sandbox.
router.post('/checkout', (_req, res) => billingDisabled(res));

router.post('/portal', async (req: BillingRequest, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isStripeBillingEnabled()) return billingDisabled(res);
  const apiKey = req.billingApiKey!;
  const user = await prisma.user.findUnique({ where: { id: apiKey.userId } });
  if (!user?.subscriptionCustomerId || user.subscriptionProvider !== 'stripe') {
    return res.status(409).json({ error: 'BILLING_CUSTOMER_NOT_AVAILABLE' });
  }
  try {
    const session = await getStripeClient().billingPortal.sessions.create({
      customer: user.subscriptionCustomerId,
      return_url: getBillingRedirectUrls().portalReturnUrl,
    });
    await appendSecurityAudit(prisma, {
      actorUserId: user.id,
      actorRole: 'brand_admin',
      action: 'billing.portal.created',
      targetType: 'billing_account',
      targetId: user.id,
      requestId: requestId(req),
      ip: req.ip,
    });
    return res.json({ url: session.url });
  } catch (error) {
    console.error('Stripe portal creation failed:', formatLogError(error));
    return res.status(502).json({ error: 'BILLING_PROVIDER_UNAVAILABLE' });
  }
});

type ClaimResult = { status: 'claimed'; attemptCount: number } | { status: 'processed' } | { status: 'busy' };

const billingEventDigest = (event: Stripe.Event) => {
  // Bind signed business data and its stable envelope. Stripe's delivery counter
  // may change on retries, and object property ordering has no business meaning.
  const canonical = JSON.stringify({
    id: event.id, type: event.type, created: event.created, livemode: event.livemode,
    account: event.account, context: event.context, apiVersion: event.api_version, data: event.data,
  }, (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
    : value);
  return crypto.createHash('sha256').update(canonical).digest('hex');
};

const claimWebhookEvent = async (event: Stripe.Event, payloadDigest: string): Promise<ClaimResult> => {
  const providerCreatedAt = event.created > 0 ? new Date(event.created * 1000) : null;
  try {
    const created = await prisma.billingWebhookEvent.create({
      data: {
        id: event.id,
        type: event.type,
        livemode: event.livemode,
        payloadDigest,
        providerCreatedAt,
      },
    });
    return { status: 'claimed', attemptCount: created.attemptCount };
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
  }

  const existing = await prisma.billingWebhookEvent.findUnique({ where: { id: event.id } });
  if (!existing) return { status: 'busy' };
  if (existing.type !== event.type || existing.livemode !== event.livemode
    || existing.providerCreatedAt?.getTime() !== providerCreatedAt?.getTime()
    || (existing.payloadDigest !== null && existing.payloadDigest !== payloadDigest)) {
    throw new Error('BILLING_EVENT_IDENTITY_CONFLICT');
  }
  if (existing.status === 'processed') return { status: 'processed' };
  const staleBefore = new Date(Date.now() - BILLING_EVENT_CLAIM_TIMEOUT_MS);
  const reclaimed = await prisma.billingWebhookEvent.updateMany({
    where: {
      id: event.id,
      attemptCount: existing.attemptCount,
      payloadDigest: existing.payloadDigest,
      OR: [
        { status: 'failed' },
        { status: 'processing', updatedAt: { lt: staleBefore } },
      ],
    },
    data: {
      status: 'processing',
      errorCode: null,
      payloadDigest,
      attemptCount: { increment: 1 },
    },
  });
  return reclaimed.count === 1
    ? { status: 'claimed', attemptCount: existing.attemptCount + 1 }
    : { status: 'busy' };
};

const resolveWebhookUser = async (input: {
  metadataUserId?: number | null;
  customerId?: string | null;
  subscriptionId?: string | null;
}, db: Prisma.TransactionClient = prisma) => {
  if (input.metadataUserId) {
    const byId = await db.user.findUnique({ where: { id: input.metadataUserId } });
    if (byId) return byId;
  }
  if (input.subscriptionId) {
    const bySubscription = await db.user.findFirst({ where: { subscriptionId: input.subscriptionId } });
    if (bySubscription) return bySubscription;
  }
  if (input.customerId) {
    return db.user.findFirst({ where: { subscriptionCustomerId: input.customerId } });
  }
  return null;
};

// All webhook writes use one transaction. Serialize per-account linkage checks
// and re-read after the try-lock so concurrent events cannot use stale bindings.
const resolveLockedWebhookUser = async (db: Prisma.TransactionClient, input: Parameters<typeof resolveWebhookUser>[0]) => {
  const candidate = await resolveWebhookUser(input, db);
  if (!candidate) return null;
  await lockBillingAccount(db, candidate.id);
  return db.user.findUnique({ where: { id: candidate.id } });
};

const isLinkedProSubscription = (user: User, customerId: string, subscriptionId: string) =>
  user.subscriptionProvider === 'stripe' && (user.subscriptionPlan ?? user.planType) === 'pro'
  && user.subscriptionCustomerId === customerId && user.subscriptionId === subscriptionId;

// A pre-retirement checkout can create a new subscription, never change an existing tier back to Pro.
const canLinkEarlierProCheckout = (user: User, subscriptionId: string) =>
  !user.subscriptionId || (user.subscriptionId !== subscriptionId
    && ['canceled', 'incomplete_expired'].includes(String(user.subscriptionStatus || '').toLowerCase()));

const ignoredRetiredPlan = (user: User) => ({ userId: user.id, plan: 'pro', status: 'ignored_retired' });

const handleUnlinkedProEvent = async (
  db: Prisma.TransactionClient, user: User, subscriptionId: string, eventKind: 'checkout' | 'subscription',
) => {
  if (canLinkEarlierProCheckout(user, subscriptionId)) {
    // A checkout can race the save of its Stripe session ID; a subscription can also arrive before checkout completion.
    const pending = await db.billingCheckoutAttempt.findFirst({
      where: {
        userId: user.id, plan: 'pro',
        ...(eventKind === 'checkout'
          ? { status: 'creating', providerSessionId: null }
          : { status: { in: ['creating', 'created'] } }),
      },
      select: { id: true },
    });
    if (pending) throw new Error('BILLING_CHECKOUT_LINK_PENDING');
  }
  return ignoredRetiredPlan(user);
};

const applySubscriptionEvent = async (event: Stripe.Event, db: Prisma.TransactionClient) => {
  const snapshot = getStripeSubscriptionSnapshot(event.data.object);
  const user = await resolveLockedWebhookUser(db, snapshot);
  if (!user) throw new Error('BILLING_USER_NOT_FOUND');
  if (!snapshot.subscriptionId || !snapshot.customerId) throw new Error('BILLING_SUBSCRIPTION_INVALID');
  if (!snapshot.plan) throw new Error('BILLING_PRICE_NOT_CONFIGURED');
  if (user.subscriptionCustomerId && user.subscriptionCustomerId !== snapshot.customerId) {
    throw new Error('BILLING_CUSTOMER_MISMATCH');
  }
  const eventCreatedAt = new Date(event.created * 1000);
  if (snapshot.plan === 'pro' && !isLinkedProSubscription(user, snapshot.customerId, snapshot.subscriptionId)) {
    // An old notification may arrive after this subscription has moved off Pro.
    if (user.subscriptionId === snapshot.subscriptionId && user.subscriptionCustomerId === snapshot.customerId
      && user.subscriptionEventCreatedAt && eventCreatedAt <= user.subscriptionEventCreatedAt) {
      return { userId: user.id, plan: snapshot.plan, status: 'ignored_stale' };
    }
    return handleUnlinkedProEvent(db, user, snapshot.subscriptionId, 'subscription');
  }
  if (
    user.subscriptionId
    && user.subscriptionId !== snapshot.subscriptionId
    && !['canceled', 'incomplete_expired'].includes(String(user.subscriptionStatus || '').toLowerCase())
  ) {
    throw new Error('BILLING_SUBSCRIPTION_MISMATCH');
  }
  const active = snapshot.status === 'active' || snapshot.status === 'trialing';
  if (active && !snapshot.currentPeriodEndsAt) throw new Error('BILLING_PERIOD_INVALID');
  if (snapshot.currentPeriodStartsAt && (!snapshot.currentPeriodEndsAt || snapshot.currentPeriodStartsAt >= snapshot.currentPeriodEndsAt)) {
    throw new Error('BILLING_PERIOD_INVALID');
  }
  await lockAccountUsage(db, user.id);
  const samePeriod = user.subscriptionProvider === 'stripe' && user.subscriptionId === snapshot.subscriptionId
    && user.subscriptionCurrentPeriodEndsAt?.getTime() === snapshot.currentPeriodEndsAt?.getTime();
  const terminal = snapshot.status === 'canceled' || snapshot.status === 'incomplete_expired';
  const eventPriority = getBillingStatePriority(snapshot.status);
  const updated = await db.user.updateMany({
    where: {
      id: user.id,
      OR: [
        { subscriptionEventCreatedAt: null },
        { subscriptionEventCreatedAt: { lt: eventCreatedAt } },
        {
          subscriptionEventCreatedAt: eventCreatedAt,
          subscriptionEventPriority: { lte: eventPriority },
        },
      ],
    },
    data: {
      selectedPlan: snapshot.plan,
      subscriptionPlan: snapshot.plan,
      subscriptionStatus: snapshot.status,
      subscriptionProvider: 'stripe',
      subscriptionCustomerId: snapshot.customerId,
      subscriptionId: snapshot.subscriptionId,
      // Existing quota and holds use the start as part of their key. Keep the
      // current window stable, then adopt the provider start on renewal.
      subscriptionCurrentPeriodStartsAt: samePeriod ? user.subscriptionCurrentPeriodStartsAt : snapshot.currentPeriodStartsAt,
      subscriptionCurrentPeriodEndsAt: snapshot.currentPeriodEndsAt,
      subscriptionEventCreatedAt: eventCreatedAt,
      subscriptionEventPriority: eventPriority,
      planType: active ? snapshot.plan : terminal ? 'canceled' : user.planType,
    },
  });
  return {
    userId: user.id,
    plan: snapshot.plan,
    status: updated.count === 1 ? snapshot.status : 'ignored_stale',
  };
};

const applyCheckoutCompleted = async (event: Stripe.Event, db: Prisma.TransactionClient) => {
  const session = event.data.object as Stripe.Checkout.Session;
  const metadataUserId = Number(session.metadata?.drapixai_user_id || session.client_reference_id);
  const customerId = stripeObjectId(session.customer);
  const subscriptionId = stripeObjectId(session.subscription);
  const plan = normalizeRecordedBillingPlan(session.metadata?.plan);
  const user = await resolveLockedWebhookUser(db, {
    metadataUserId: Number.isSafeInteger(metadataUserId) && metadataUserId > 0 ? metadataUserId : null,
    customerId,
    subscriptionId,
  });
  if (!user || !customerId || !subscriptionId || !plan) throw new Error('BILLING_CHECKOUT_LINK_INVALID');
  const attempt = await db.billingCheckoutAttempt.findUnique({ where: { providerSessionId: session.id } });
  if (attempt && (attempt.userId !== user.id || attempt.plan !== plan)) throw new Error('BILLING_CHECKOUT_LINK_INVALID');
  if (user.subscriptionCustomerId && user.subscriptionCustomerId !== customerId) {
    throw new Error('BILLING_CUSTOMER_MISMATCH');
  }
  if (plan === 'pro' && !isLinkedProSubscription(user, customerId, subscriptionId)) {
    if (!attempt) return handleUnlinkedProEvent(db, user, subscriptionId, 'checkout');
    if (attempt.status !== 'created' || !canLinkEarlierProCheckout(user, subscriptionId)) return ignoredRetiredPlan(user);
  }
  if (user.subscriptionId && user.subscriptionId !== subscriptionId
    && !['canceled', 'incomplete_expired'].includes(String(user.subscriptionStatus || '').toLowerCase())) {
    throw new Error('BILLING_SUBSCRIPTION_MISMATCH');
  }
  const eventCreatedAt = new Date(event.created * 1000);
  const updated = await db.user.updateMany({
    where: {
      id: user.id,
      OR: [
        { subscriptionEventCreatedAt: null },
        { subscriptionEventCreatedAt: { lt: eventCreatedAt } },
      ],
    },
    data: {
      selectedPlan: plan,
      subscriptionPlan: plan,
      subscriptionProvider: 'stripe',
      subscriptionCustomerId: customerId,
      subscriptionId,
    },
  });
  await db.billingCheckoutAttempt.updateMany({
    where: { providerSessionId: session.id, userId: user.id },
    data: { status: 'completed' },
  });
  return {
    userId: user.id,
    plan,
    status: updated.count === 1 ? 'checkout_completed' : 'ignored_stale',
  };
};

const applyInvoiceEvent = async (event: Stripe.Event, paid: boolean, db: Prisma.TransactionClient, current: Stripe.Subscription | undefined) => {
  const invoice = event.data.object as Stripe.Invoice;
  const subscriptionId = getStripeInvoiceSubscriptionId(invoice);
  if (!subscriptionId) {
    return { userId: null, plan: null, status: 'ignored_non_subscription_invoice' };
  }
  const customerId = stripeObjectId(invoice.customer);
  const user = await resolveLockedWebhookUser(db, { customerId, subscriptionId });
  if (!user) throw new Error('BILLING_USER_NOT_FOUND');
  if (user.subscriptionId && user.subscriptionId !== subscriptionId) {
    throw new Error('BILLING_SUBSCRIPTION_MISMATCH');
  }
  if (customerId && user.subscriptionCustomerId && user.subscriptionCustomerId !== customerId) {
    throw new Error('BILLING_CUSTOMER_MISMATCH');
  }
  if (!customerId || !invoice.id || (paid && invoice.status !== 'paid')) {
    throw new Error('BILLING_INVOICE_INVALID');
  }
  // An invoice payment is not the current subscription state: an older invoice
  // can be paid after cancellation or after a newer invoice has failed.
  if (!current || current.id !== subscriptionId || stripeObjectId(current.customer) !== customerId
    || current.livemode !== isStripeLiveMode()) throw new Error('BILLING_SUBSCRIPTION_MISMATCH');
  if (stripeObjectId(current.latest_invoice) !== invoice.id) {
    return { userId: user.id, plan: null, status: 'ignored_historical_invoice' };
  }
  return applySubscriptionEvent({ ...event, data: { object: current } } as Stripe.Event, db);
};

const processWebhookEvent = async (event: Stripe.Event, db: Prisma.TransactionClient, current: Stripe.Subscription | undefined) => {
  if (event.type === 'checkout.session.completed') return applyCheckoutCompleted(event, db);
  if (event.type.startsWith('customer.subscription.')) return applySubscriptionEvent(event, db);
  if (event.type === 'invoice.paid') return applyInvoiceEvent(event, true, db, current);
  if (event.type === 'invoice.payment_failed') return applyInvoiceEvent(event, false, db, current);
  return { userId: null, plan: null, status: 'ignored' };
};

// Provider I/O is outside the database transaction; it never holds SQL locks.
const prepareInvoiceSubscription = async (event: Stripe.Event) => {
  if (!['invoice.paid', 'invoice.payment_failed'].includes(event.type)) return undefined;
  const invoice = event.data.object as Stripe.Invoice;
  const subscriptionId = getStripeInvoiceSubscriptionId(invoice);
  if (!subscriptionId) return undefined;
  if (!invoice.id || !stripeObjectId(invoice.customer) || (event.type === 'invoice.paid' && invoice.status !== 'paid')) {
    throw new Error('BILLING_INVOICE_INVALID');
  }
  return getStripeClient().subscriptions.retrieve(subscriptionId);
};

stripeWebhookRouter.post('/', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isStripeBillingEnabled()) return billingDisabled(res);
  if (!Buffer.isBuffer(req.body)) return res.status(400).json({ error: 'STRIPE_RAW_BODY_REQUIRED' });
  let event: Stripe.Event;
  try {
    event = verifyStripeWebhook(req.body, String(req.headers['stripe-signature'] || ''));
  } catch {
    return res.status(400).json({ error: 'STRIPE_SIGNATURE_INVALID' });
  }
  if (event.livemode !== isStripeLiveMode()) {
    return res.status(400).json({ error: 'STRIPE_MODE_MISMATCH' });
  }

  let claim: ClaimResult;
  let payloadDigest: string;
  try { payloadDigest = billingEventDigest(event); }
  catch { return res.status(400).json({ error: 'STRIPE_EVENT_INVALID' }); }
  try { claim = await claimWebhookEvent(event, payloadDigest); }
  catch (error) {
    if (error instanceof Error && error.message === 'BILLING_EVENT_IDENTITY_CONFLICT') {
      return res.status(409).json({ error: 'BILLING_EVENT_IDENTITY_CONFLICT' });
    }
    throw error;
  }
  if (claim.status === 'processed') return res.json({ received: true, duplicate: true });
  if (claim.status === 'busy') {
    res.setHeader('Retry-After', '5');
    return res.status(409).json({ error: 'STRIPE_EVENT_PROCESSING' });
  }
  const attemptCount = claim.attemptCount;

  try {
    const current = await prepareInvoiceSubscription(event);
    await runDatabaseTransaction(prisma, async db => {
      // This conditional write also locks the receipt row until commit. A
      // reclaimed old worker may neither apply state nor complete/fail its heir.
      const owned = await db.billingWebhookEvent.updateMany({
        where: { id: event.id, status: 'processing', attemptCount }, data: { errorCode: null },
      });
      if (owned.count !== 1) throw new Error('BILLING_EVENT_CLAIM_LOST');
      const result = await processWebhookEvent(event, db, current);
      await appendSecurityAuditInTransaction(db, {
        actorUserId: result.userId,
        actorRole: 'billing_provider',
        action: `billing.webhook.${event.type}`,
        targetType: 'billing_event',
        targetId: event.id,
        metadata: {
          plan: result.plan,
          status: result.status,
          livemode: event.livemode,
        },
      });
      const completed = await db.billingWebhookEvent.updateMany({
        where: { id: event.id, status: 'processing', attemptCount },
        data: { status: 'processed', processedAt: new Date(), errorCode: null },
      });
      if (completed.count !== 1) throw new Error('BILLING_EVENT_CLAIM_LOST');
    });
    return res.json({ received: true });
  } catch (error) {
    const errorCode = error instanceof Error && /^[A-Z0-9_]{3,64}$/.test(error.message)
      ? error.message
      : 'BILLING_EVENT_PROCESSING_FAILED';
    await prisma.billingWebhookEvent.updateMany({
      where: { id: event.id, status: 'processing', attemptCount },
      data: { status: 'failed', errorCode },
    }).catch(() => undefined);
    console.error('Stripe webhook processing failed:', formatLogError(error));
    return res.status(500).json({ error: 'STRIPE_EVENT_PROCESSING_FAILED' });
  }
});

export default router;
