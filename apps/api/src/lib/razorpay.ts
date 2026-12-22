import { createHmac, timingSafeEqual } from 'node:crypto';
import { getMonthlyPriceMinor, PUBLIC_PLAN_KEYS, releasedQuality, type PublicPlanKey } from './plans';
import type { Quality } from './subscription-credits';
import { currencies, trialLine as RAZORPAY_TRIAL_LINE, trialLineFor } from './product-catalog';
import { enrollmentAllowed, type BillingMode } from './billing-enrollment';
import { founders } from './launch-offers.json';
import { founderPriceMinor, matchesTrialTerms, resolveTrial, type TrialTerms } from './trial-terms';
export { RAZORPAY_TRIAL_LINE };
export type RazorpayCurrency = 'INR' | 'USD';
export type RazorpayOffer = {
  quality: Quality;
  plan: PublicPlanKey;
  currency: RazorpayCurrency;
  monthlyAmountMinor: number;
  planId: string;
  totalCount: number;
  founderPercent?: number;
};

export const isRazorpayBillingEnabled = () => process.env.DRAPIXAI_RAZORPAY_BILLING_ENABLED === '1';

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name}_REQUIRED`);
  return value;
}

function providerId(value: unknown, prefix: string): string {
  if (typeof value !== 'string' || !value.startsWith(prefix + '_')
    || !/^[A-Za-z0-9]{1,64}$/.test(value.slice(prefix.length + 1))) {
    throw new Error('RAZORPAY_ID_INVALID');
  }
  return value;
}

function positiveInteger(value: string, max: number): number {
  if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > max) {
    throw new Error('RAZORPAY_OFFER_CONFIG_INVALID');
  }
  return Number(value);
}

export const getRazorpayAccountId = () => providerId(required('DRAPIXAI_RAZORPAY_ACCOUNT_ID'), 'acc');

export function razorpayMode(): BillingMode {
  const environment = process.env.DRAPIXAI_API_ENVIRONMENT;
  const key = process.env.DRAPIXAI_RAZORPAY_KEY_ID?.trim();
  if (!key && !isRazorpayBillingEnabled()) return environment === 'live' ? 'live' : 'test';
  if (environment === 'sandbox' && /^rzp_test_[A-Za-z0-9]{1,64}$/.test(key || '')) return 'test';
  if (environment === 'live' && /^rzp_live_[A-Za-z0-9]{1,64}$/.test(key || '')) return 'live';
  throw new Error('RAZORPAY_SANDBOX_REQUIRED_OR_LIVE_KEY_MISMATCH');
}

export const razorpayEnrollmentEnabled = () => isRazorpayBillingEnabled() && enrollmentAllowed(razorpayMode());

export function getRazorpayOffers(): RazorpayOffer[] {
  if (!isRazorpayBillingEnabled()) return [];
  const mode = razorpayMode();
  if (!enrollmentAllowed(mode)) return [];
  const totalCount = positiveInteger(required('DRAPIXAI_RAZORPAY_TOTAL_COUNT'), 119);
  const offers: RazorpayOffer[] = [];
  const planIds = new Set<string>();
  for (const plan of PUBLIC_PLAN_KEYS) {
    for (const currency of currencies) {
      const suffix = plan.toUpperCase() + '_' + currency;
      const id = process.env['DRAPIXAI_RAZORPAY_PLAN_' + suffix]?.trim();
      const amount = process.env['DRAPIXAI_RAZORPAY_AMOUNT_' + suffix]?.trim();
      if (!id && !amount) continue;
      if (!id || planIds.has(id)) throw new Error('RAZORPAY_OFFER_CONFIG_INVALID');
      const planId = providerId(id, 'plan');
      const monthlyAmountMinor = getMonthlyPriceMinor(plan, currency);
      if (amount && amount !== String(monthlyAmountMinor)) throw new Error('RAZORPAY_CATALOG_PRICE_MISMATCH');
      planIds.add(planId);
      offers.push({ plan, currency, monthlyAmountMinor, planId, totalCount, quality: 'standard' });
    }
  }
  if (!offers.length) throw new Error('RAZORPAY_OFFERS_REQUIRED');
  return addReleasedOffers(offers);
}

export function assertRazorpayEnvironment(): void {
  if (!isRazorpayBillingEnabled()) return;
  razorpayMode();
  getRazorpayAccountId();
  const keySecret = required('DRAPIXAI_RAZORPAY_KEY_SECRET');
  if (keySecret === required('DRAPIXAI_RAZORPAY_WEBHOOK_SECRET')) throw new Error('RAZORPAY_SECRETS_MUST_DIFFER');
  for (const offer of getRazorpayOffers()) resolveTrial(offer.currency, razorpayMode());
}

export function verifyRazorpayWebhook(raw: Buffer, signature: string): boolean {
  if (!isRazorpayBillingEnabled()) return false;
  razorpayMode();
  if (!Buffer.isBuffer(raw) || typeof signature !== 'string' || !/^[a-fA-F0-9]{64}$/.test(signature)) return false;
  const expected = createHmac('sha256', required('DRAPIXAI_RAZORPAY_WEBHOOK_SECRET')).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('RAZORPAY_RESPONSE_INVALID');
  return value as JsonObject;
}

function entity(value: unknown, kind: string): JsonObject {
  const result = object(value);
  if (result.entity !== kind) throw new Error('RAZORPAY_RESPONSE_INVALID');
  return result;
}

function text(value: unknown): string {
  if (typeof value !== 'string' || !value.length) throw new Error('RAZORPAY_RESPONSE_INVALID');
  return value;
}

function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('RAZORPAY_RESPONSE_INVALID');
  return value;
}

function optionalTime(value: unknown): number | null {
  return value == null ? null : integer(value);
}

function hostedUrl(value: unknown): string | null {
  if (value == null) return null;
  const url = new URL(text(value));
  if (url.origin !== 'https://rzp.io' || url.username || url.password || url.search || url.hash
    || !/^\/(?:rzp|i)\/[A-Za-z0-9]+$/.test(url.pathname)) {
    throw new Error('RAZORPAY_HOSTED_URL_INVALID');
  }
  return url.href;
}

async function request(path: string, body?: JsonObject, method = body ? 'POST' : 'GET'): Promise<JsonObject> {
  if (!isRazorpayBillingEnabled()) throw Error('RAZORPAY_DISABLED');
  razorpayMode();
  const basic = Buffer.from(required('DRAPIXAI_RAZORPAY_KEY_ID') + ':' + required('DRAPIXAI_RAZORPAY_KEY_SECRET')).toString('base64');
  // A timed-out subscription POST may already have created a chargeable mandate.
  // Its caller must reconcile the original attempt before initiating another one.
  try {
    const response = await fetch('https://api.razorpay.com/v1/' + path, {
      method,
      headers: { Authorization: 'Basic ' + basic, Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('RAZORPAY_REQUEST_FAILED');
    }
    return object(await response.json());
  } catch {
    // Upstream bodies and transport errors may contain customer details.
    throw new Error('RAZORPAY_REQUEST_FAILED');
  }
}

export async function monthlyBillPaymentLink(id: string, amount: number, currency = 'INR') {
  if (currency !== 'INR' && currency !== 'USD') throw Error('BILL_CURRENCY_INVALID');
  if (!razorpayEnrollmentEnabled()) throw Error('BILLING_UNAVAILABLE');
  const reference = encodeURIComponent(id);
  const existing = await request('payment_links?reference_id=' + reference);
  if (!Array.isArray(existing.payment_links)) throw Error('INVALID_PAYMENT_LINK_LIST');
  const link = existing.payment_links.length ? object(existing.payment_links[0]) :
    await request('payment_links', { amount, currency, reference_id: id,
      description: 'DrapixAI monthly API usage', accept_partial: false,
      notes: { drapixai_bill: id } });
  if (link.reference_id !== id || link.amount !== amount || link.currency !== currency
    || link.status !== 'created' || object(link.notes).drapixai_bill !== id) throw Error('BILL_LINK_UNAVAILABLE');
  return hostedUrl(link.short_url);
}

export async function verifyRazorpayPlan(offer: RazorpayOffer): Promise<void> {
  const plan = entity(await request('plans/' + providerId(offer.planId, 'plan')), 'plan');
  const item = object(plan.item);
  if (plan.id !== offer.planId || plan.period !== 'monthly' || plan.interval !== 1
    || item.active !== true || item.amount !== offer.monthlyAmountMinor || item.currency !== offer.currency
    || (item.unit_amount != null && item.unit_amount !== offer.monthlyAmountMinor)) {
    throw new Error('RAZORPAY_PLAN_MISMATCH');
  }
}

function subscriptionRecord(value: unknown) {
  const sub = entity(value, 'subscription');
  const notes: Record<string, string> = {};
  if (sub.notes && !Array.isArray(sub.notes)) {
    const attemptId = object(sub.notes).drapixai_attempt;
    if (typeof attemptId === 'string') notes.drapixai_attempt = attemptId;
  }
  return {
    id: providerId(sub.id, 'sub'), plan_id: providerId(sub.plan_id, 'plan'), status: text(sub.status),
    customer_id: sub.customer_id == null ? null : providerId(sub.customer_id, 'cust'),
    payment_method: sub.payment_method == null ? null : text(sub.payment_method),
    start_at: optionalTime(sub.start_at), expire_by: optionalTime(sub.expire_by),
    current_start: optionalTime(sub.current_start), current_end: optionalTime(sub.current_end),
    total_count: integer(sub.total_count), paid_count: integer(sub.paid_count), quantity: integer(sub.quantity),
    has_scheduled_changes: sub.has_scheduled_changes === true, short_url: hostedUrl(sub.short_url), notes,
  };
}
export type RazorpaySubscription = ReturnType<typeof subscriptionRecord>;

// A separate provider plan stops after twelve monthly charges. Never silently
// fall back to the ordinary price when a founder plan has not been provisioned.
export function founderOffer(base:RazorpayOffer, percent:number): RazorpayOffer | null {
  const monthlyAmountMinor = founderPriceMinor(base.monthlyAmountMinor,base.quality,percent);
  if (base.founderPercent !== undefined || monthlyAmountMinor === null) return null;
  const suffix = [base.plan,base.currency,base.quality,percent].join('_').toUpperCase();
  const id = process.env['DRAPIXAI_RAZORPAY_FOUNDER_PLAN_'+suffix]?.trim();
  if (!id || id === base.planId) return null;
  return {...base, planId:providerId(id,'plan'), totalCount:founders.months, founderPercent:percent, monthlyAmountMinor};
}

export async function createRazorpaySubscription(input: {
  offer: RazorpayOffer; terms: TrialTerms; attemptId: string; startAt: number; expireBy: number;
}): Promise<RazorpaySubscription> {
  const {offer, attemptId, startAt, expireBy} = input;
  if (!/^[A-Za-z0-9-]{1,100}$/.test(attemptId) || !Number.isSafeInteger(startAt) || !Number.isSafeInteger(expireBy)
    || expireBy <= Date.now() / 1000 || startAt <= expireBy) throw new Error('RAZORPAY_SUBSCRIPTION_INPUT_INVALID');
  const base = getRazorpayOffers().find(row => row.plan === offer.plan && row.quality === offer.quality && row.currency === offer.currency);
  const configured = base && offer.founderPercent !== undefined ? founderOffer(base,offer.founderPercent) : base;
  if (!configured || configured.planId !== offer.planId || configured.quality !== offer.quality || configured.currency !== offer.currency || configured.plan !== offer.plan
    || configured.monthlyAmountMinor !== offer.monthlyAmountMinor || configured.totalCount !== offer.totalCount) {
    throw new Error('RAZORPAY_OFFER_CONFIG_INVALID');
  }
  const trial = resolveTrial(offer.currency, razorpayMode());
  if (!matchesTrialTerms(input.terms, trial)) throw Error('RAZORPAY_TRIAL_TERMS_CHANGED');
  if (startAt !== expireBy + trial.trialDays * 86400) throw Error('RAZORPAY_TRIAL_PERIOD_INVALID');
  const sub = subscriptionRecord(await request('subscriptions', {
    plan_id: offer.planId, total_count: offer.totalCount, quantity: 1,
    customer_notify: false, start_at: startAt, expire_by: expireBy,
    notes: { drapixai_attempt: attemptId },
    addons: [{ item: { name: trialLineFor(trial.trialDays), amount: trial.trialAmountMinor, currency: offer.currency } }],
  }));
  if (sub.plan_id !== offer.planId || sub.notes.drapixai_attempt !== attemptId || sub.start_at !== startAt
    || sub.expire_by !== expireBy || sub.total_count !== offer.totalCount || sub.quantity !== 1 || sub.status !== 'created'
    || !sub.short_url) throw new Error('RAZORPAY_SUBSCRIPTION_MISMATCH');
  return sub;
}

export async function fetchRazorpaySubscription(id: string): Promise<RazorpaySubscription> {
  const sub = subscriptionRecord(await request('subscriptions/' + providerId(id, 'sub')));
  if (sub.id !== id) throw new Error('RAZORPAY_SUBSCRIPTION_MISMATCH');
  return sub;
}

export async function cancelRazorpaySubscription(id: string, atCycleEnd: boolean): Promise<RazorpaySubscription> {
  const sub = subscriptionRecord(await request('subscriptions/' + providerId(id, 'sub') + '/cancel', { cancel_at_cycle_end: atCycleEnd }));
  if (sub.id !== id) throw new Error('RAZORPAY_SUBSCRIPTION_MISMATCH');
  return sub;
}

function invoiceRecord(value: unknown) {
  const inv = entity(value, 'invoice');
  if (!Array.isArray(inv.line_items)) throw new Error('RAZORPAY_RESPONSE_INVALID');
  return {
    id: providerId(inv.id, 'inv'), status: text(inv.status),
    subscription_id: inv.subscription_id == null ? null : providerId(inv.subscription_id, 'sub'),
    payment_id: inv.payment_id == null ? null : providerId(inv.payment_id, 'pay'),
    amount: integer(inv.amount), amount_paid: integer(inv.amount_paid), currency: text(inv.currency),
    paid_at: optionalTime(inv.paid_at), billing_start: optionalTime(inv.billing_start), billing_end: optionalTime(inv.billing_end),
    short_url: hostedUrl(inv.short_url),
    line_items: inv.line_items.map(value => {
      const line = object(value);
      return { name: text(line.name), amount: integer(line.amount), quantity: integer(line.quantity),
        type: line.type == null ? null : text(line.type), currency: line.currency == null ? null : text(line.currency) };
    }),
  };
}
export type RazorpayInvoice = ReturnType<typeof invoiceRecord>;

export async function fetchRazorpayInvoice(id: string): Promise<RazorpayInvoice> {
  const invoice = invoiceRecord(await request('invoices/' + providerId(id, 'inv')));
  if (invoice.id !== id) throw new Error('RAZORPAY_INVOICE_MISMATCH');
  return invoice;
}

export async function fetchRazorpaySubscriptionInvoices(id: string): Promise<RazorpayInvoice[]> {
  const path = 'invoices?subscription_id=' + providerId(id, 'sub') + '&count=100&skip=';
  const invoices: RazorpayInvoice[] = [];
  // At most 119 monthly cycles plus the initial trial. Refuse an unexpectedly
  // unbounded or unscoped provider response instead of returning partial proof.
  for (let skip = 0; skip < 200; skip += 100) {
    const page = entity(await request(path + skip), 'collection');
    if (!Array.isArray(page.items) || page.items.length > 100) throw new Error('RAZORPAY_RESPONSE_INVALID');
    for (const item of page.items) {
      const invoice = invoiceRecord(item);
      if (invoice.subscription_id !== id) throw new Error('RAZORPAY_INVOICE_MISMATCH');
      invoices.push(invoice);
    }
    if (page.items.length < 100) return invoices;
  }
  throw new Error('RAZORPAY_INVOICE_PAGE_LIMIT');
}

export async function fetchRazorpayPayment(id: string) {
  const payment = entity(await request('payments/' + providerId(id, 'pay')), 'payment');
  if (payment.id !== id) throw new Error('RAZORPAY_PAYMENT_MISMATCH');
  return {
    id, walletCustomer: payment.notes && !Array.isArray(payment.notes)
      ? object(payment.notes).drapixai_wallet_customer : undefined,
    invoice_id: payment.invoice_id == null ? null : providerId(payment.invoice_id, 'inv'),
    order_id: payment.order_id == null ? null : providerId(payment.order_id, 'order'),
    status: text(payment.status), captured: payment.captured === true, amount: integer(payment.amount),
    amount_refunded: integer(payment.amount_refunded), currency: text(payment.currency),
    method: text(payment.method), created_at: integer(payment.created_at),
  };
}

export function sandboxCommerceEnabled() {
  return razorpayEnrollmentEnabled() && razorpayMode() === 'test';
}

// Checkout and cycle-end changes must resolve to the same provider plan.
function addReleasedOffers(offers: RazorpayOffer[]) {
  if (!releasedQuality('hd')) return offers;
  for (const offer of [...offers]) {
    const suffix = offer.plan.toUpperCase() + '_' + offer.currency;
    const id = process.env['DRAPIXAI_RAZORPAY_HD_PLAN_' + suffix];
    if (!id) continue;
    const planId = providerId(id, 'plan');
    if (offers.some(o => o.planId === planId)) throw Error('RAZORPAY_OFFER_CONFIG_INVALID');
    const monthlyAmountMinor = positiveInteger(required('DRAPIXAI_RAZORPAY_HD_AMOUNT_' + suffix), 2147483647);
    offers.push({ ...offer, planId, quality: 'hd', monthlyAmountMinor });
  }
  return offers;
}

export async function scheduleRazorpayPlan(id: string, planId: string, end: Date) {
  if (!sandboxCommerceEnabled()) throw Error('BILLING_UNAVAILABLE');
  const result = subscriptionRecord(await request('subscriptions/' + providerId(id, 'sub'), {
    plan_id: providerId(planId, 'plan'), schedule_change_at: 'cycle_end', customer_notify: true,
  }, 'PATCH'));
  if (result.id !== id || !result.has_scheduled_changes || result.status !== 'active'
    || result.current_end !== end.getTime() / 1000) throw Error('SCHEDULE_NOT_CONFIRMED');
}

type OrderTerms = { id: string; currency: string; amountMinor: number };
export async function razorpayCreditOrder(terms: OrderTerms, paidOrderId?: string) {
  if (!sandboxCommerceEnabled()) throw Error('BILLING_UNAVAILABLE');
  const order = entity(paidOrderId
    ? await request('orders/' + providerId(paidOrderId, 'order'))
    : await request('orders', { amount: terms.amountMinor, currency: terms.currency, receipt: terms.id,
        partial_payment: false, notes: { drapixai_pack: terms.id } }), 'order');
  const id = providerId(order.id, 'order');
  if (order.amount !== terms.amountMinor || order.currency !== terms.currency || order.receipt !== terms.id
    || object(order.notes).drapixai_pack !== terms.id
    || (paidOrderId ? id !== paidOrderId || order.status !== 'paid' || order.amount_paid !== terms.amountMinor || order.amount_due !== 0
      : order.status !== 'created' || order.amount_paid !== 0 || order.amount_due !== terms.amountMinor)) {
    throw Error('TOP_UP_ORDER_MISMATCH');
  }
  return id;
}
