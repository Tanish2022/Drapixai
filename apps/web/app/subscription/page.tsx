'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CreditCard, ExternalLink, Gauge, Loader2, ShieldCheck, Store, UserCircle2 } from 'lucide-react';
import { useThemePreference } from '@/app/lib/theme-client';
import WorkspaceHeader from '@/app/components/WorkspaceHeader';
import { LoadFailure } from '@/app/components/FeedbackMessage';
import { requestJson, userError, WebsiteError } from '@/app/lib/user-feedback';
import { RazorpayCheckout, RazorpayManagement } from './RazorpayBilling';
import MeteredApiBilling from './MeteredApiBilling';
import SubscriptionCredits from './SubscriptionCredits';

type UsageData = {
  planType: string;
  planName: string;
  selectedPlanName?: string | null;
  subscriptionPlanName?: string | null;
  subscriptionStatus?: string | null;
  subscriptionProvider?: string | null;
  subscriptionCurrentPeriodEndsAt?: string | null;
  trialDaysLeft: number;
  rendersUsed: number;
  quota: number;
  quotaRemaining: number;
  quotaReserved?: number;
  domain?: string;
  storeConnected?: boolean;
  companyName?: string | null;
  email?: string | null;
};

export default function SubscriptionPage() {
  const router = useRouter();
  const themePreference = useThemePreference();
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [billingAction, setBillingAction] = useState<string | null>(null);
  const [billingError, setBillingError] = useState<string | null>(null);
  const [billingNotice, setBillingNotice] = useState<'success' | 'canceled' | null>(null);

  useEffect(() => {
    let active = true;

    const bootstrap = async () => {
      try {
        const summary = await requestJson<UsageData>('/api/dashboard/proxy/analytics/summary', { cache: 'no-store' });
        if (typeof summary.planName !== 'string' || typeof summary.quotaRemaining !== 'number') throw new Error('INVALID_SUMMARY');
        if (active) setUsage(summary);
      } catch (error) {
        if (!active) return;
        if (error instanceof WebsiteError && error.status === 401) router.replace('/auth/login?next=/subscription');
        else setLoadError(userError(error, 'We could not load subscription details. Please try again.'));
      }
    };

    bootstrap();
    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('billing');
    setBillingNotice(value === 'success' || value === 'canceled' ? value : null);
  }, []);

  const pageClass = themePreference === 'light' ? 'min-h-screen bg-[#f4f6f2] text-[#172019]' : 'min-h-screen bg-[#0f1511] text-[#edf2ed]';
  const cardClass = useMemo(
    () =>
      themePreference === 'light'
        ? 'border border-black/10 bg-white p-6 text-[#172019]'
        : 'border border-white/10 bg-[#151c17] p-6 text-[#edf2ed]',
    [themePreference]
  );
  const panelClass = useMemo(
    () =>
      themePreference === 'light'
        ? 'border border-black/10 bg-[#f4f6f2] p-4'
        : 'border border-white/10 bg-[#101712] p-4',
    [themePreference]
  );
  const mutedTextClass = themePreference === 'light' ? 'text-[#68736b]' : 'text-[#aab6ac]';
  const strongTextClass = themePreference === 'light' ? 'text-[#172019]' : 'text-[#edf2ed]';

  const openBillingPortal = async () => {
    setBillingAction('portal');
    setBillingError(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const payload = await requestJson('/api/dashboard/proxy/billing/portal', {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
        cache: 'no-store',
      }, { fallback: 'Billing could not be opened. Check your subscription before trying again.' });
      if (typeof payload.url !== 'string') throw new Error('INVALID_BILLING_RESPONSE');
      const hostedUrl = new URL(payload.url);
      if (hostedUrl.protocol !== 'https:' || hostedUrl.hostname !== 'billing.stripe.com') {
        throw new Error('BILLING_REDIRECT_REJECTED');
      }
      window.location.assign(hostedUrl.toString());
    } catch (error) {
      setBillingError(userError(error, 'We could not verify the billing destination. Contact support before trying again.'));
      setBillingAction(null);
    }
  };

  if (loadError) return <LoadFailure title="Subscription details are unavailable" message={loadError} />;
  if (!usage) {
    return (
      <main id="main-content" tabIndex={-1} className="flex min-h-screen items-center justify-center bg-[#f4f6f2] px-6 text-[#172019]">
        <div className="border-t border-black/10 p-8">
          <p className="text-[#68736b]">Loading subscription details...</p>
        </div>
      </main>
    );
  }

  const isQuotaExhausted = usage.quota > 0 && usage.quotaRemaining <= 0;
  if (usage.planType === 'api_metered') return (
    <main id="main-content" tabIndex={-1} className={pageClass}><WorkspaceHeader active="subscription" />
      <div className="mx-auto max-w-5xl px-5 py-10"><h1 className="text-3xl font-bold">API usage and bills</h1><MeteredApiBilling /></div>
    </main>
  );
  const isQuotaLow = usage.quotaRemaining > 0 && usage.quotaRemaining <= Math.max(50, Math.ceil(usage.quota * 0.1));
  const renewalStopped = ['non_renewing', 'canceled', 'cancelled', 'expired', 'completed'].includes(usage.subscriptionStatus || '');

  return (
    <main id="main-content" tabIndex={-1} className={pageClass}>
      <WorkspaceHeader active="subscription" />
      <div className="mx-auto max-w-[1440px] px-5 py-10 sm:px-8 lg:px-12">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-10">
          <div>
            <p className={`mb-3 text-xs font-bold uppercase ${themePreference === 'light' ? 'text-[#31725b]' : 'text-[#7fb29a]'}`}>Usage and plan</p>
            <h1 className={`font-serif text-4xl leading-tight ${strongTextClass}`}>Your plan and usage</h1>
          </div>
          <div className="flex gap-3">
            <Link prefetch={false} href="/dashboard" className="inline-flex items-center justify-center border border-black/15 bg-white px-4 py-2 text-sm font-semibold text-[#172019] hover:bg-[#eef2ed]">
              Open Dashboard
            </Link>
            <Link href="/pricing" className="inline-flex items-center justify-center bg-[#183f32] px-4 py-2 text-sm font-semibold text-white hover:bg-[#245a48]">
              View Pricing
            </Link>
            <Link href="/pricing#calculator" className={`inline-flex min-h-11 items-center px-4 text-sm font-semibold underline underline-offset-4 ${strongTextClass}`}>Estimate monthly costs</Link>
          </div>
        </div>

        {['none', 'expired', 'canceled'].includes(usage.planType) && <MeteredApiBilling />}
        {billingNotice === 'success' ? (
          <div className={`mb-8 border p-5 ${themePreference === 'light' ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100'}`}>
            Checkout returned. Your plan will update after billing verification confirms the subscription.
          </div>
        ) : billingNotice === 'canceled' ? (
          <div className={`mb-8 border p-5 ${themePreference === 'light' ? 'border-amber-200 bg-amber-50 text-amber-950' : 'border-amber-400/30 bg-amber-500/10 text-amber-100'}`}>
            Checkout was closed. Check the subscription details below and refresh if you completed a payment.
          </div>
        ) : null}

        {billingError ? (
          <div role="alert" className={`mb-8 border p-5 ${themePreference === 'light' ? 'border-rose-200 bg-rose-50 text-rose-950' : 'border-rose-400/30 bg-rose-500/10 text-rose-100'}`}>
            {billingError}
          </div>
        ) : null}

        {isQuotaExhausted ? (
          <div className={`mb-8 rounded-[28px] border p-6 ${themePreference === 'light' ? 'border-rose-200 bg-rose-50/90' : 'border-rose-400/30 bg-rose-500/10'}`}>
            <p className={`text-xs font-bold uppercase ${themePreference === 'light' ? 'text-rose-700' : 'text-rose-200'}`}>Usage limit reached</p>
            <h2 className={`mt-2 text-2xl font-bold ${themePreference === 'light' ? 'text-rose-950' : 'text-white'}`}>This plan has no try-ons remaining for the current period.</h2>
            <p className={`mt-3 max-w-3xl text-sm leading-7 ${themePreference === 'light' ? 'text-rose-900/80' : 'text-rose-100/80'}`}>
              Try-ons pause when your balance runs out. If available, buy a top-up below or wait for renewal. Scheduled plan changes start with your next paid cycle.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link href="/pricing" className={`inline-flex items-center justify-center rounded-md px-4 py-2 text-sm font-medium ${themePreference === 'light' ? 'bg-rose-600 text-white hover:bg-rose-700' : 'bg-rose-500 text-white hover:bg-rose-400'} transition-colors`}>
                Compare plans
              </Link>
              <a href="mailto:support@drapixai.com?subject=DrapixAI%20Quota%20Upgrade" className={`inline-flex items-center justify-center rounded-md border px-4 py-2 text-sm font-medium ${themePreference === 'light' ? 'border-rose-200 text-rose-800 hover:bg-rose-100' : 'border-rose-300/30 text-rose-100 hover:bg-white/[0.05]'} transition-colors`}>
                Contact sales
              </a>
            </div>
          </div>
        ) : isQuotaLow ? (
          <div className={`mb-8 rounded-[28px] border p-6 ${themePreference === 'light' ? 'border-amber-200 bg-amber-50/90' : 'border-amber-400/30 bg-amber-500/10'}`}>
            <p className={`text-xs font-bold uppercase ${themePreference === 'light' ? 'text-amber-700' : 'text-amber-200'}`}>Quota running low</p>
            <p className={`mt-2 text-sm leading-7 ${themePreference === 'light' ? 'text-amber-900/80' : 'text-amber-100/80'}`}>
              You have {usage.quotaRemaining} try-ons left. Review your balance and any available top-ups below before your next renewal.
            </p>
          </div>
        ) : null}

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6 mb-8">
          <div className={cardClass}>
            <CreditCard className="w-8 h-8 text-[#31725b] mb-4" />
            <p className={`text-sm mb-2 ${mutedTextClass}`}>Current Plan</p>
            <p className="text-2xl font-bold">{usage.planName}</p>
            {usage.planType === 'trial' && usage.selectedPlanName ? (
              <p className={`text-xs mt-2 ${mutedTextClass}`}>Selected paid plan after trial: {usage.selectedPlanName}</p>
            ) : null}
          </div>

          <div className={cardClass}>
            <Gauge className="w-8 h-8 text-[#31725b] mb-4" />
            <p className={`text-sm mb-2 ${mutedTextClass}`}>Usage This Period</p>
            <p className="text-2xl font-bold">{usage.rendersUsed} / {usage.quota}</p>
            {(usage.quotaReserved || 0) > 0 && <p className={`mt-2 text-xs ${mutedTextClass}`}>{usage.quotaReserved} try-on(s) are in progress or awaiting confirmation. They are not yet counted as completed usage. Contact support if they remain pending.</p>}
            <p className={`text-xs mt-2 ${isQuotaExhausted ? (themePreference === 'light' ? 'text-rose-700' : 'text-rose-300') : isQuotaLow ? (themePreference === 'light' ? 'text-amber-700' : 'text-amber-300') : mutedTextClass}`}>
              {isQuotaExhausted ? 'No try-ons remaining this period' : `${usage.quotaRemaining} try-ons remaining`}
            </p>
          </div>

          <div className={cardClass}>
            <ShieldCheck className="w-8 h-8 text-emerald-400 mb-4" />
            <p className={`text-sm mb-2 ${mutedTextClass}`}>Subscription Status</p>
            <p className="text-2xl font-bold capitalize">{(usage.subscriptionStatus || 'inactive').replace(/_/g, ' ')}</p>
            <p className={`text-xs mt-2 ${mutedTextClass}`}>
              {usage.planType === 'trial'
                ? `${usage.trialDaysLeft} day(s) left in trial`
                : usage.subscriptionCurrentPeriodEndsAt
                  ? `${renewalStopped ? 'Period ends' : 'Renews around'} ${new Date(usage.subscriptionCurrentPeriodEndsAt).toLocaleDateString()}`
                  : 'Renewal date not set'}
            </p>
          </div>

          <div className={cardClass}>
            <Store className={`w-8 h-8 mb-4 ${usage.storeConnected ? 'text-emerald-400' : 'text-amber-300'}`} />
            <p className={`text-sm mb-2 ${mutedTextClass}`}>Web Store Status</p>
            <p className="text-2xl font-bold">{usage.storeConnected ? 'Connected' : 'Not Connected'}</p>
            <p className={`text-xs mt-2 ${mutedTextClass}`}>{usage.domain && usage.domain !== '*' ? usage.domain : 'No authorized domain set yet'}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_0.8fr] gap-6">
          <div className={cardClass}>
            <div className="flex items-center gap-3 mb-4">
              <UserCircle2 className="w-6 h-6 text-[#31725b]" />
              <h2 className="text-2xl font-semibold">Account Summary</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div className={panelClass}>
                <p className={`mb-1 ${mutedTextClass}`}>Account Email</p>
                <p className={`${strongTextClass} break-all`}>{usage.email || 'Not available'}</p>
              </div>
              <div className={panelClass}>
                <p className={`mb-1 ${mutedTextClass}`}>Company / Brand</p>
                <p className={strongTextClass}>{usage.companyName || 'Not set yet'}</p>
              </div>
              <div className={panelClass}>
                <p className={`mb-1 ${mutedTextClass}`}>Public Plan Path</p>
                <p className={strongTextClass}>{usage.subscriptionPlanName || usage.selectedPlanName || usage.planName}</p>
              </div>
              <div className={panelClass}>
                <p className={`mb-1 ${mutedTextClass}`}>Connected Domain</p>
                <p className={strongTextClass}>{usage.domain && usage.domain !== '*' ? usage.domain : 'Not connected yet'}</p>
              </div>
            </div>
          </div>

          <div className={cardClass}>
            <h2 className="text-2xl font-semibold mb-4">Next Best Actions</h2>
            <div className="space-y-3 text-sm">
              <div className={panelClass}>
                <p className={`font-medium mb-2 ${strongTextClass}`}>1. Finish storefront verification</p>
                <p className={mutedTextClass}>
                  {usage.storeConnected
                    ? 'Your storefront is linked. Check ownership and product approval before inviting shoppers.'
                    : 'Save the domain in settings, add the verification tag, and confirm that DrapixAI can trust the storefront before launch.'}
                </p>
              </div>
              <div className={panelClass}>
                <p className={`font-medium mb-2 ${strongTextClass}`}>2. Validate products and onboarding flow</p>
                <p className={mutedTextClass}>Sync eligible catalog products, upload their garment photos, and review private try-ons before showing the widget to shoppers.</p>
              </div>
              <div className={panelClass}>
                <p className={`font-medium mb-2 ${strongTextClass}`}>3. Increase volume only after validation</p>
                <p className={mutedTextClass}>
                  {isQuotaExhausted
                    ? 'Try-ons are paused at your limit. Check your renewal date or contact support about available options. Reaching the limit never triggers an early debit.'
                    : 'Use the trial or current plan to confirm quality, catalog readiness, and traffic fit before increasing monthly volume or moving into a sales-led rollout.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3 mt-6">
              <Link prefetch={false} href="/settings" className="inline-flex items-center gap-2 rounded-md border border-[color:var(--border-soft)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--elevated)]">
                Open Settings
              </Link>
              <Link href="/help" className="inline-flex items-center gap-2 rounded-md border border-[color:var(--border-soft)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--elevated)]">
                Integration Help
              </Link>
              <Link href="/pricing" className="inline-flex items-center gap-2 rounded-md border border-[#77a08b] px-4 py-2 text-sm hover:bg-white/[0.05] transition-colors">
                Compare plans
                <ExternalLink className="w-4 h-4" />
              </Link>
              {isQuotaExhausted ? (
                <a href="mailto:support@drapixai.com?subject=DrapixAI%20Quota%20Upgrade" className="inline-flex items-center gap-2 rounded-md border border-rose-400/30 px-4 py-2 text-sm hover:bg-white/[0.05] transition-colors">
                  Contact Sales
                </a>
              ) : null}
            </div>
          </div>
        </div>

        <section className={`${cardClass} mt-6`} aria-labelledby="secure-billing-heading">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className={`mb-2 text-xs font-bold uppercase ${themePreference === 'light' ? 'text-[#31725b]' : 'text-[#7fb29a]'}`}>Secure hosted billing</p>
              <h2 id="secure-billing-heading" className="text-2xl font-semibold">Subscription billing</h2>
            </div>
            {usage.subscriptionProvider === 'stripe' ? (
              <button
                type="button"
                onClick={openBillingPortal}
                disabled={billingAction !== null}
                className="inline-flex min-h-11 items-center justify-center gap-2 border border-black/15 bg-white px-4 py-2 text-sm font-semibold text-[#172019] transition-colors hover:bg-[#eef2ed] disabled:cursor-wait disabled:opacity-60"
              >
                {billingAction === 'portal' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
                Manage billing
              </button>
            ) : null}
          </div>
          {usage.subscriptionProvider === 'stripe' ? (
            <p className={`mt-6 border-t pt-5 text-sm ${themePreference === 'light' ? 'border-black/10' : 'border-white/10'} ${mutedTextClass}`}>
              Use Manage billing to change plan, update payment details, review invoices, or cancel renewal without creating a duplicate subscription.
            </p>
          ) : usage.subscriptionProvider === 'razorpay' ? (
            <>
              <RazorpayManagement renewalStopped={renewalStopped} />
              {['starter','growth'].includes(usage.planType) && <SubscriptionCredits />}
            </>
          ) : !usage.subscriptionProvider && usage.planType === 'none' ? <RazorpayCheckout /> : (
            <p className={`mt-5 text-sm ${mutedTextClass}`}>For changes to this plan, <a className="underline" href="mailto:support@drapixai.com">contact billing support</a>.</p>
          )}
        </section>
      </div>
    </main>
  );
}
