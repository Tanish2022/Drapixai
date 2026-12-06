import { BillingCheckoutAttempt } from '@prisma/client';
import {
  fetchRazorpayPayment, fetchRazorpaySubscriptionInvoices, RAZORPAY_TRIAL_LINE,
  type RazorpayInvoice, type RazorpaySubscription,
} from './razorpay';

export function matchesRazorpayAgreement(subscription: RazorpaySubscription, attempt: BillingCheckoutAttempt) {
  return subscription.notes.drapixai_attempt === attempt.id
    && subscription.plan_id === attempt.providerPlanId && subscription.quantity === 1
    && subscription.total_count === attempt.billingCycles && !subscription.has_scheduled_changes
    && subscription.start_at != null && subscription.start_at * 1000 === attempt.recurringStartAt?.getTime();
}

type PaidInvoice = { invoiceId: string; paymentId: string; paidAt: Date };
type PaidPeriod = PaidInvoice & { start: Date; end: Date };
export type RazorpayEvidence = { trial: PaidInvoice | null; renewal: PaidPeriod | null };

export async function getRazorpayEvidence(subscription: RazorpaySubscription, attempt: BillingCheckoutAttempt): Promise<RazorpayEvidence> {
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
      || !(payment.method === 'card' || (payment.method === 'upi' && payment.currency === 'INR'))) return null;
    return { invoiceId: invoice.id, paymentId: payment.id, paidAt: new Date(invoice.paid_at * 1000) };
  }

  const trialInvoice = paid.find(invoice => (!attempt.trialInvoiceId || invoice.id === attempt.trialInvoiceId)
    && invoice.amount === 100 && invoice.paid_at! * 1000 <= attempt.expiresAt.getTime()
    && invoice.line_items.some(item => item.name === RAZORPAY_TRIAL_LINE && item.quantity === 1 && item.amount === 100));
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
