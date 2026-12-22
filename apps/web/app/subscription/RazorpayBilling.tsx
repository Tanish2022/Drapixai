'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { requestJson, userError, WebsiteError } from '@/app/lib/user-feedback';
import { trialAvailability, trialDetailsUrl, upiAvailable } from '@/app/lib/trial-offer';
import { storefrontScope } from '../lib/product-info';
import planCatalog, { isPublicPlan, type PublicPlanKey } from '../../../api/src/lib/product-catalog';
import { matchesTrialTerms, trialTerms, validStandardQuote, type TrialTerms } from '../../../api/src/lib/trial-terms';

type Offer = TrialTerms & {
  plan: PublicPlanKey;
  quality: 'standard' | 'hd';
  currency: 'INR' | 'USD';
  monthlyAmountMinor: number;
  totalCount: number;
  founderPercent?: number;
};

const endpoint = '/api/dashboard/proxy/billing/razorpay';
const buttonStyle = 'inline-flex min-h-11 items-center justify-center bg-[#183f32] px-4 py-2 text-sm font-semibold text-white hover:bg-[#245a48] disabled:cursor-not-allowed disabled:opacity-60';
const offerKey = (offer: Offer) => `${offer.plan}-${offer.currency}-${offer.quality}`;
const planName = (offer: Offer) => planCatalog[offer.plan].name + (offer.quality === 'hd' ? ' HD' : ' Standard');
const money = (amount: number, currency: Offer['currency']) => new Intl.NumberFormat(
  currency === 'INR' ? 'en-IN' : 'en-US',
  { style: 'currency', currency, minimumFractionDigits: amount % 100 === 0 ? 0 : 2 },
).format(amount / 100);

function isOffer(value: unknown): value is Offer {
  if (!value || typeof value !== 'object') return false;
  const offer = value as Partial<Offer>;
  return isPublicPlan(offer.plan)
    && (offer.currency === 'INR' || offer.currency === 'USD')
    && (offer.trialVersion === 'legacy-v1' || offer.trialVersion === 'public-v1')
    && matchesTrialTerms(offer, trialTerms(offer.currency, offer.trialVersion))
    && (offer.quality === 'standard'
      ? validStandardQuote(planCatalog[offer.plan].monthlyAmountMinor[offer.currency], offer.monthlyAmountMinor,
          offer.totalCount, offer.founderPercent)
      : offer.quality === 'hd' && Number.isSafeInteger(offer.monthlyAmountMinor) && Number(offer.monthlyAmountMinor) > 0
        && typeof offer.totalCount === 'number' && Number.isSafeInteger(offer.totalCount) && offer.totalCount > 0);
}

function parseCatalog(value: Record<string, unknown>): Offer[] {
  if (value.enabled === false) return [];
  if (value.enabled !== true || value.mode !== 'test' || !Array.isArray(value.offers) || !value.offers.every(isOffer)) {
    throw new Error('INVALID_RAZORPAY_OFFERS');
  }
  if (new Set(value.offers.map(offerKey)).size !== value.offers.length) throw new Error('DUPLICATE_RAZORPAY_OFFER');
  return value.offers;
}

function openRazorpayUrl(address: string) {
  const url = new URL(address);
  if (url.origin !== 'https://rzp.io' || url.username || url.password || url.search || url.hash
    || !/^\/(?:rzp|i)\/[A-Za-z0-9]+$/.test(url.pathname)) throw new Error('INVALID_RAZORPAY_LINK');
  window.location.assign(url.href);
}

// Reuse the same attempt if the merchant returns from hosted checkout or reloads
// this tab. The API also scopes the key to the authenticated account.
function checkoutAttemptKey(offer: Offer, fallback: Map<string, { key: string; expires: number }>) {
  const slot = `drapixai.razorpay.test.${offer.trialVersion}.${offerKey(offer)}.${offer.monthlyAmountMinor}.${offer.totalCount}.${offer.trialDays}.${offer.trialAmountMinor}`;
  let stored = fallback.get(slot);
  try {
    const saved = window.sessionStorage.getItem(slot);
    if (saved) stored = JSON.parse(saved);
  } catch { /* Storage can be disabled. The in-memory attempt still prevents duplicate clicks. */ }
  if (stored && typeof stored.key === 'string' && /^[a-f0-9-]{36}$/.test(stored.key) && stored.expires > Date.now()) return stored.key;
  const attempt = { key: crypto.randomUUID(), expires: Date.now() + 15 * 60 * 1000 };
  fallback.set(slot, attempt);
  try { window.sessionStorage.setItem(slot, JSON.stringify(attempt)); } catch { /* Use the per-page fallback. */ }
  return attempt.key;
}

export function RazorpayCheckout() {
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [selection, setSelection] = useState('');
  const [consented, setConsented] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const keys = useRef(new Map<string, { key: string; expires: number }>());
  const offer = offers?.find(item => offerKey(item) === selection);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result = await requestJson<Record<string, unknown>>(`${endpoint}/offers`, { cache: 'no-store', signal: controller.signal });
        const catalog = parseCatalog(result);
        if (!controller.signal.aborted) setOffers(catalog);
      } catch {
        if (!controller.signal.aborted) setLoadFailed(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [reload]);

  async function openCheckout() {
    if (!offer || !consented || pending.current) return;
    pending.current = true;
    setOpening(true);
    setError('');
    try {
      const key = checkoutAttemptKey(offer, keys.current);
      const payload = await requestJson<{ url: string }>(`${endpoint}/checkout`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({ plan: offer.plan, quality: offer.quality, currency: offer.currency, monthlyAmountMinor: offer.monthlyAmountMinor,
          totalCount: offer.totalCount, ...trialTerms(offer.currency, offer.trialVersion), mode: 'test', consent: true }),
        cache: 'no-store',
      }, { fallback: 'Checkout could not open. Refresh the page to check the current offer before trying again.' });
      openRazorpayUrl(payload.url);
    } catch (reason) {
      setError(userError(reason, 'We could not verify the checkout link. Contact support before trying again.'));
      pending.current = false;
      setOpening(false);
    }
  }

  if (loadFailed) return (
    <div className="mt-5 text-sm" role="status">
      Billing options could not be loaded.{' '}
      <button className="underline" type="button" onClick={() => { setLoadFailed(false); setReload(value => value + 1); }}>Try again</button>
    </div>
  );
  if (offers === null) return <p className="mt-5 text-sm" role="status">Loading billing options…</p>;
  if (!offers.length) return <p className="mt-5 text-sm">{trialAvailability} <Link className="underline" href={trialDetailsUrl}>View trial details</Link></p>;

  return (
    <div className="mt-5 max-w-2xl space-y-4">
      <p className="text-sm leading-6"><strong>Razorpay test mode.</strong> This checkout simulates the paid trial and recurring mandate. No real money is charged.</p>
      <label className="block text-sm font-semibold">
        Plan and billing currency
        <select className="mt-2 block min-h-11 w-full border border-[#9aada2] bg-white px-3 text-[#172019]"
          value={selection} disabled={opening} onChange={event => { setSelection(event.target.value); setConsented(false); setError(''); }}>
          <option value="">Choose a plan</option>
          {offers.map(item => <option key={offerKey(item)} value={offerKey(item)}>{planName(item)} · {money(item.monthlyAmountMinor, item.currency)} {item.currency} per month</option>)}
        </select>
      </label>
      {offer && (
        <>
          <div className="border-l-2 border-[#77a08b] pl-4 text-sm leading-6">
            <p><strong>{money(offer.trialAmountMinor, offer.currency)} for the {offer.trialDays}-day trial.</strong> The trial fee is a separate one-time charge.</p>
            <p>Try-ons pause after {offer.trialQuota} successful Standard deliveries. Reaching the limit won’t start monthly billing early. The renewal reminder is scheduled {offer.reminderHours} hours before the first monthly charge.</p>
            <p>Then {money(offer.monthlyAmountMinor, offer.currency)} {offer.currency} per month for {planName(offer)}, for up to {offer.totalCount} monthly payments. Cancel in your subscription settings before the first renewal to avoid the monthly charge.</p>
            <p>Your monthly plan includes {planCatalog[offer.plan].quota.toLocaleString('en-US')} successful {storefrontScope.toLowerCase()} try-ons shared across the storefront and API.</p>
            <p>{offer.currency === 'INR' && upiAvailable ? 'Authorize by card or UPI AutoPay where available.' : 'Authorize recurring payments by card.'}</p>
          </div>
          <label className="flex items-start gap-3 text-sm leading-6">
            <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={consented} disabled={opening} onChange={event => setConsented(event.target.checked)} />
            <span>I agree to the one-time trial charge and authorize the monthly automatic payments shown above in test mode.</span>
          </label>
          <button type="button" className={buttonStyle} disabled={!consented || opening} onClick={openCheckout}>
            {opening ? 'Opening checkout…' : 'Continue to Razorpay test checkout'}
          </button>
        </>
      )}
      {error && <p className="text-sm font-semibold" role="alert">{error}</p>}
    </div>
  );
}

export function RazorpayManagement({ renewalStopped }: { renewalStopped: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [openingInvoice, setOpeningInvoice] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  async function viewInvoice() {
    setOpeningInvoice(true);
    setError('');
    try {
      const result = await requestJson<{ url: string }>(`${endpoint}/trial-invoice`, { cache: 'no-store' });
      openRazorpayUrl(result.url);
    } catch (reason) {
      setError(reason instanceof WebsiteError && reason.status === 404
        ? 'Your trial invoice is not available yet. Check again after payment verification.'
        : userError(reason, 'We could not open the trial invoice. Please contact billing support.'));
      setOpeningInvoice(false);
    }
  }
  async function cancel() {
    if (!confirming || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await requestJson<{ canceled: boolean }>(`${endpoint}/cancel`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }), cache: 'no-store',
      }, { fallback: 'We could not confirm cancellation. Check your subscription status or contact support.' });
      if (result.canceled !== true) throw new Error('CANCELLATION_UNCONFIRMED');
      window.location.reload();
    } catch (reason) {
      setError(userError(reason, 'We could not confirm cancellation. Refresh your subscription details or contact support.'));
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="mt-5 space-y-3 text-sm">
      <p>{renewalStopped ? 'Automatic payments have stopped.' : 'Razorpay test subscription. Cancel to stop future payments. You keep access until the end of your verified trial or paid period.'}</p>
      <button type="button" className="me-4 underline" disabled={confirming || busy || openingInvoice} onClick={viewInvoice}>
        {openingInvoice ? 'Opening invoice…' : 'View trial invoice'}
      </button>
      {!renewalStopped && (confirming ? (
        <div className="flex flex-wrap gap-4">
          <button className={buttonStyle} type="button" disabled={busy} onClick={cancel}>{busy ? 'Canceling…' : 'Confirm cancellation'}</button>
          <button type="button" disabled={busy} className="underline" onClick={() => { setConfirming(false); setError(''); }}>Keep subscription</button>
        </div>
      ) : <button type="button" disabled={openingInvoice} className="underline" onClick={() => setConfirming(true)}>Cancel test subscription</button>)}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
