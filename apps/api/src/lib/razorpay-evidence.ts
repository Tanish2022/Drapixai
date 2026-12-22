import { trialLineFor } from './product-catalog';
import { matchesTrialTerms, trialTerms, type TrialVersion } from './trial-terms';
import type { BillingCheckoutAttempt, Prisma } from '@prisma/client';
import {
  fetchRazorpayPayment, fetchRazorpaySubscriptionInvoices, razorpayMode,
  type RazorpayInvoice, type RazorpaySubscription,
} from './razorpay';

export function matchesRazorpayAgreement(subscription: RazorpaySubscription, attempt: BillingCheckoutAttempt, expectedSchedule = false) {
  return subscription.notes.drapixai_attempt === attempt.id
    && subscription.plan_id === attempt.providerPlanId && subscription.quantity === 1
    && subscription.total_count === attempt.billingCycles && (expectedSchedule || !subscription.has_scheduled_changes)
    && subscription.start_at != null && subscription.start_at * 1000 === attempt.recurringStartAt?.getTime();
}

type PaidInvoice = { invoiceId: string; paymentId: string; paidAt: Date };
type PaidPeriod = PaidInvoice & { start: Date; end: Date };
export type RazorpayEvidence = { trial: PaidInvoice | null; renewal: PaidPeriod | null };

// Read the consent recorded atomically with this checkout. A future catalog
// edit must never reprice a payment, a delayed webhook or an old invoice.
type RecordedTrial = { fee: number; days: number; upi: boolean; version?: TrialVersion };
export async function recordedTrial(db: Pick<Prisma.TransactionClient, 'securityAuditLog'>, attempt: BillingCheckoutAttempt): Promise<RecordedTrial> {
  const entry = await db.securityAuditLog.findFirst({
    where: { action: 'billing.razorpay.trial_consent', targetType: 'billing_checkout', targetId: attempt.id,
      actorUserId: attempt.userId, outcome: 'success' },
    select: { metadata: true }, orderBy: { id: 'asc' },
  });
  const data = entry?.metadata;
  if (!data || typeof data !== 'object' || Array.isArray(data)
    || data.currency !== attempt.currency || data.plan !== attempt.plan || (data.quality ?? 'standard') !== attempt.quality
    || typeof data.trialAmountMinor !== 'number' || !Number.isSafeInteger(data.trialAmountMinor) || data.trialAmountMinor <= 0
    || typeof data.trialDays !== 'number' || !Number.isSafeInteger(data.trialDays) || data.trialDays <= 0
    || attempt.recurringStartAt?.getTime() !== attempt.expiresAt.getTime() + data.trialDays * 86400000) {
    throw Error('RAZORPAY_TRIAL_CONSENT_MISMATCH');
  }
  // Before payment options were recorded, all INR checkouts allowed UPI.
  const upi = data.currency === 'INR' && (data.upi === undefined || data.upi === true);
  const consent = { fee: data.trialAmountMinor, days: data.trialDays, upi };
  if (data.trialVersion === undefined) {
    if (data.mode !== undefined || data.trialQuota !== undefined || razorpayMode() === 'live') throw Error('RAZORPAY_TRIAL_CONSENT_MISMATCH');
    return consent;
  }
  if ((data.trialVersion !== 'public-v1' && data.trialVersion !== 'legacy-v1')
    || (data.currency !== 'INR' && data.currency !== 'USD') || data.mode !== razorpayMode()
    || data.monthlyAmountMinor !== attempt.monthlyAmountMinor || data.totalCount !== attempt.billingCycles
    || data.firstChargeAt !== attempt.recurringStartAt.toISOString() || typeof data.upi !== 'boolean'
    || !matchesTrialTerms(data, trialTerms(data.currency, data.trialVersion))) throw Error('RAZORPAY_TRIAL_CONSENT_MISMATCH');
  return { ...consent, version: data.trialVersion };
}

export async function getRazorpayEvidence(subscription: RazorpaySubscription, attempt: BillingCheckoutAttempt,
  { fee, days, upi }: Awaited<ReturnType<typeof recordedTrial>>): Promise<RazorpayEvidence> {
  const invoices = await fetchRazorpaySubscriptionInvoices(subscription.id);
  const now = Math.floor(Date.now() / 1000);
  const paid = invoices.filter(invoice => invoice.subscription_id === subscription.id && invoice.status === 'paid'
    && invoice.currency === attempt.currency && invoice.amount_paid === invoice.amount && invoice.payment_id
    && invoice.paid_at && invoice.paid_at > 0 && invoice.paid_at <= now);

  async function paymentFor(invoice?: RazorpayInvoice): Promise<PaidInvoice | null> {
    if (!invoice?.payment_id || !invoice.paid_at) return null;
    const payment = await fetchRazorpayPayment(invoice.payment_id);
    if (payment.invoice_id !== invoice.id || payment.id !== invoice.payment_id
      || payment.status !== 'captured' || payment.captured !== true || payment.amount_refunded !== 0
      || payment.currency !== invoice.currency || payment.amount !== invoice.amount
      || !(payment.method === 'card' || (upi && payment.method === 'upi' && payment.currency === 'INR'))) return null;
    return { invoiceId: invoice.id, paymentId: payment.id, paidAt: new Date(invoice.paid_at * 1000) };
  }

  const trialInvoice = paid.find(invoice => (!attempt.trialInvoiceId || invoice.id === attempt.trialInvoiceId)
    && invoice.amount === fee && invoice.paid_at! * 1000 <= attempt.expiresAt.getTime()
    && invoice.line_items.some(item => item.name === trialLineFor(days) && item.quantity === 1 && item.amount === fee));
  const renewalInvoice = paid.find(invoice => invoice.id !== trialInvoice?.id && invoice.amount === attempt.monthlyAmountMinor
    && !!invoice.billing_start && !!invoice.billing_end && invoice.billing_start >= subscription.start_at!
    && invoice.billing_start <= now && invoice.billing_end > now
    && ((invoice.billing_start === subscription.current_start && invoice.billing_end === subscription.current_end)
      || invoice.id === attempt.renewalInvoiceId));
  const [trial, payment] = await Promise.all([paymentFor(trialInvoice), paymentFor(renewalInvoice)]);
  const renewal = payment && renewalInvoice ? {
    ...payment, start: new Date(renewalInvoice.billing_start! * 1000),
    end: new Date(renewalInvoice.billing_end! * 1000)
  } : null;
  return { trial, renewal };
}
