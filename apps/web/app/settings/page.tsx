'use client';

import Link from 'next/link';
import DeveloperKeys from './DeveloperKeys';
import MerchantAuthenticator from './MerchantAuthenticator';
import FeedbackMessage, { LoadFailure, useFeedback } from '@/app/components/FeedbackMessage';
import { getApiErrorMessage, requestJson, userError, WebsiteError, timedFetch as fetch, copyText } from '@/app/lib/user-feedback';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  CheckCircle2,
  Copy,
  CreditCard,
  KeyRound,
  Mail,
  MoonStar,
  Phone,
  Settings2,
  Shield,
  Store,
  SunMedium,
  UserCircle2,
} from 'lucide-react';
import { signOut } from 'next-auth/react';
import WorkspaceHeader from '@/app/components/WorkspaceHeader';
import CustomerId from '@/app/components/CustomerId';
import { useWorkspaceAnchor } from '@/app/lib/use-workspace-anchor';

type UsageData = {
  email?: string | null;
  companyName?: string | null;
  planName: string;
  planType?: string;
  selectedPlanName?: string | null;
  subscriptionStatus?: string | null;
  quotaRemaining: number;
  domain?: string;
  storeConnected?: boolean;
  storeVerified?: boolean;
  storeVerifiedAt?: string | null;
  catalogSyncSource?: string | null;
  catalogFeedUrl?: string | null;
  catalogLastSyncedAt?: string | null;
  catalogLastSyncStatus?: string | null;
};

type AccountProfile = {
  customerId?: string;
  email: string;
  emailVerifiedAt?: string | null;
  companyName?: string | null;
  mobileNumber?: string | null;
  themePreference?: 'dark' | 'light';
  domain?: string | null;
  storeConnected?: boolean;
  storeVerified?: boolean;
  connectedShopifyDomain?: string | null;
  storeVerificationToken?: string | null;
  storeVerificationMetaTag?: string | null;
  storeVerifiedAt?: string | null;
  catalogSyncSource?: string | null;
  catalogFeedUrl?: string | null;
  catalogLastSyncedAt?: string | null;
  catalogLastSyncStatus?: string | null;
};

const THEME_STORAGE_KEY = 'drapixai-theme';
const dashboardApiPath = (path: string) => '/api/dashboard/proxy/' + path.replace(/^\/+/, '');

const applyTheme = (theme: 'dark' | 'light') => {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(THEME_STORAGE_KEY, theme); } catch { /* The saved account setting remains available without local storage. */ }
};

export default function SettingsPage() {
  const router = useRouter();
  const [apiKey, setApiKey] = useState('');
  const [wrappingPublicKey, setWrappingPublicKey] = useState('');
  const [encryptedKey, setEncryptedKey] = useState('');
  const [storefrontKeyExists, setStorefrontKeyExists] = useState(false);
  const [keyFactor, setKeyFactor] = useState('');
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [isBootstrapping, setIsBootstrapping] = useState(true);
  const { feedback, notify: setToast, dismiss, run: runAction, busy: actionBusy } = useFeedback();
  const [loadError, setLoadError] = useState('');
  useWorkspaceAnchor(Boolean(profile));

  const [companyName, setCompanyName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [themePreference, setThemePreference] = useState<'dark' | 'light'>('light');
  const [storeDomain, setStoreDomain] = useState('');
  const [storeSyncSource, setStoreSyncSource] = useState<'manual' | 'feed_url' | 'shopify' | 'woocommerce'>('manual');
  const [storeFeedUrl, setStoreFeedUrl] = useState('');
  const [verificationMetaTag, setVerificationMetaTag] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [newEmail, setNewEmail] = useState('');
  const [currentEmailOtp, setCurrentEmailOtp] = useState('');
  const [newEmailOtp, setNewEmailOtp] = useState('');
  const [emailOtpRequested, setEmailOtpRequested] = useState(false);

  useEffect(() => {
    let active = true;

    const bootstrap = async () => {
      try {
        const [summaryResponse, profileResponse, keyStatusResponse] = await Promise.all([
          fetch(dashboardApiPath('analytics/summary')),
          fetch(dashboardApiPath('account/profile')),
          fetch(dashboardApiPath('analytics/api-key/status'), { cache: 'no-store' }),
        ]);

        if ([summaryResponse, profileResponse, keyStatusResponse].some(response => response.status === 401)) {
          router.replace('/auth/login?next=/settings'); return;
        }
        const failed = [summaryResponse, profileResponse, keyStatusResponse].find(response => !response.ok);
        if (failed) throw new WebsiteError(getApiErrorMessage(null, 'Account details are temporarily unavailable.', failed.status));

        if (!active) return;
        setApiKey('dashboard-session');
        const summaryPayload = (await summaryResponse.json().catch(() => null)) as UsageData | null;
        const profilePayload = (await profileResponse.json().catch(() => null)) as AccountProfile | null;
        const keyStatusPayload = (await keyStatusResponse.json().catch(() => null)) as { exists?: boolean } | null;
        if (!summaryPayload || typeof summaryPayload.planName !== 'string' || !profilePayload || typeof profilePayload.email !== 'string') throw new Error('INVALID_ACCOUNT_RESPONSE');
        if (!active) return;

        setUsage(summaryPayload);
        setProfile(profilePayload);
        setStorefrontKeyExists(Boolean(keyStatusPayload?.exists));
        setCompanyName(profilePayload?.companyName || summaryPayload?.companyName || '');
        setMobileNumber(profilePayload?.mobileNumber || '');
        setThemePreference(profilePayload?.themePreference || 'light');
        setStoreDomain(profilePayload?.domain || summaryPayload?.domain || '');
        setStoreSyncSource((profilePayload?.catalogSyncSource as 'manual' | 'feed_url' | 'shopify' | 'woocommerce') || 'manual');
        setStoreFeedUrl(profilePayload?.catalogFeedUrl || '');
        setVerificationMetaTag(profilePayload?.storeVerificationMetaTag || '');
        applyTheme((profilePayload?.themePreference || 'light') as 'dark' | 'light');
      } catch (error) {
        if (active) {
          setLoadError(userError(error, 'We could not load your account settings. Please try again.'));
        }
      } finally {
        if (active) {
          setIsBootstrapping(false);
        }
      }
    };

    bootstrap();
    return () => {
      active = false;
    };
  }, [router]);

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

  const mutedTextClass = themePreference === 'light' ? 'text-[#59665e]' : 'text-[#aab6ac]';
  const sectionTitleClass = themePreference === 'light' ? 'text-[#172019]' : 'text-white';
  const strongTextClass = themePreference === 'light' ? 'text-[#172019]' : 'text-[#edf2ed]';
  const pageClass = themePreference === 'light' ? 'min-h-screen bg-[#f4f6f2] text-[#172019]' : 'min-h-screen bg-[#0f1511] text-[#edf2ed]';

  const handleLogout = async () => {
    await requestJson('/api/dashboard/session', { method: 'DELETE' });
    await signOut({ redirect: false });
    router.push('/');
  };

  const handleSaveProfile = async () => {
    if (!apiKey) return;
    const response = await fetch(dashboardApiPath('account/profile'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        companyName,
        mobileNumber,
        themePreference
    })
    }).catch(() => null);

    const payload = (await response?.json().catch(() => null)) as Partial<AccountProfile> | null;
    if (!response?.ok || !payload || 'error' in payload) {
      setToast('Unable to save profile settings right now.', 'error');
      return;
    }

    applyTheme(themePreference);
    setProfile((current) => ({
      ...(current || ({} as AccountProfile)),
      companyName: payload?.companyName ?? companyName,
      mobileNumber: payload?.mobileNumber ?? mobileNumber,
      themePreference
    }));
    setUsage((current) => (current ? { ...current, companyName } : current));
    setToast('Profile settings updated.');
  };

  const handlePasswordChange = async () => {
    if (!apiKey) return;
    if (!currentPassword || !newPassword || !confirmPassword) {
      setToast('Fill the current password and both new password fields.', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      setToast('New password confirmation does not match.', 'error');
      return;
    }

    const response = await fetch(dashboardApiPath('account/password'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        currentPassword,
        newPassword
    })
    }).catch(() => null);

    const payload = (await response?.json().catch(() => null)) as {
      error?: string;
      debugCurrentEmailOtp?: string;
      debugNewEmailOtp?: string;
    } | null;
    if (!response?.ok || !payload || 'error' in payload) {
      setToast(getApiErrorMessage(payload, 'Unable to change your password. Check the current password and new password requirements.', response?.status), 'error');
      return;
    }

    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setToast('Password updated. Please sign in again.', 'success');
    await fetch('/api/dashboard/session', { method: 'DELETE' }).catch(() => null);
    router.replace('/auth/login?next=/settings');
  };

  const manageApiKey = async (action: 'rotate' | 'revoke') => {
    if (!apiKey) return;
    if (storefrontKeyExists && !window.confirm('This disables the current server key and its API access tokens. Continue?')) return;
    const response = await fetch(dashboardApiPath('analytics/api-key/' + action), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mfaCode: keyFactor, ...(action === 'rotate' && { publicKey: wrappingPublicKey.trim() }) }),
    }).catch(() => null);

    const payload = (await response?.json().catch(() => null)) as { encryptedKey?: string; error?: string } | null;
    const nextApiKey = payload?.encryptedKey?.trim() || '';
    if (!response?.ok || (action === 'rotate' && !nextApiKey)) {
      setToast(getApiErrorMessage(payload, 'Unable to update the server key right now.', response?.status), 'error');
      return;
    }

    setKeyFactor('');
    setEncryptedKey(nextApiKey);
    setStorefrontKeyExists(action === 'rotate');
    setToast(action === 'revoke' ? 'Server key revoked.' : 'Decrypt the encrypted key on your server and store it in your secret settings.');
  };

  const handleSaveStoreConnection = async () => {
    if (!apiKey) return;
    const response = await fetch(dashboardApiPath('account/store'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        domain: storeDomain,
        syncSource: storeSyncSource,
        feedUrl: storeFeedUrl
    })
    }).catch(() => null);

    const payload = (await response?.json().catch(() => null)) as {
      error?: string;
      domain?: string;
      storeVerificationMetaTag?: string;
      storeVerified?: boolean;
      storeVerifiedAt?: string | null;
      catalogSyncSource?: string | null;
      catalogFeedUrl?: string | null;
    } | null;
    if (!response?.ok || !payload || 'error' in payload) {
      setToast(getApiErrorMessage(payload, 'Unable to save store settings. Check the store domain and feed URL.', response?.status), 'error');
      return;
    }

    setStoreDomain(payload?.domain || storeDomain);
    setStoreFeedUrl(payload?.catalogFeedUrl || storeFeedUrl);
    setStoreSyncSource((payload?.catalogSyncSource as 'manual' | 'feed_url' | 'shopify' | 'woocommerce') || storeSyncSource);
    setVerificationMetaTag(payload?.storeVerificationMetaTag || verificationMetaTag);
    setProfile((current) =>
      current
        ? {
            ...current,
            domain: payload?.domain || current.domain,
            storeVerified: payload?.storeVerified ?? current.storeVerified,
            storeVerifiedAt: payload?.storeVerifiedAt ?? null,
            catalogSyncSource: payload?.catalogSyncSource || current.catalogSyncSource,
            catalogFeedUrl: payload?.catalogFeedUrl || current.catalogFeedUrl,
            storeVerificationMetaTag: payload?.storeVerificationMetaTag || current.storeVerificationMetaTag,
          }
        : current
    );
    setUsage((current) =>
      current
        ? {
            ...current,
            domain: payload?.domain || current.domain,
            storeConnected: Boolean((payload?.domain || current.domain) && (payload?.storeVerified ?? current.storeVerified)),
            storeVerified: payload?.storeVerified ?? current.storeVerified,
            storeVerifiedAt: payload?.storeVerifiedAt ?? null,
            catalogSyncSource: payload?.catalogSyncSource || current.catalogSyncSource,
            catalogFeedUrl: payload?.catalogFeedUrl || current.catalogFeedUrl,
          }
        : current
    );
    setToast('Store settings saved. Add the verification meta tag to your storefront next.');
  };

  const handleVerifyStore = async () => {
    if (!apiKey) return;
    const response = await fetch(dashboardApiPath('account/store/verify'), {
      method: 'POST',
    }).catch(() => null);

    const payload = (await response?.json().catch(() => null)) as {
      error?: string;
      message?: string;
      reason?: string;
      storeVerified?: boolean;
      storeVerifiedAt?: string | null;
    } | null;
    if (!response?.ok || !payload || 'error' in payload) {
      setToast(getApiErrorMessage(payload, 'Store verification did not finish. Check the domain and verification tag.', response?.status), 'error');
      return;
    }
    if (payload.storeVerified !== true) { setToast('Store ownership could not be confirmed. Check the saved domain and verification tag.', 'error'); return; }

    setProfile((current) =>
      current ? { ...current, storeVerified: true, storeVerifiedAt: payload?.storeVerifiedAt || new Date().toISOString() } : current
    );
    setUsage((current) =>
      current
        ? {
            ...current,
            storeConnected: true,
            storeVerified: true,
            storeVerifiedAt: payload?.storeVerifiedAt || new Date().toISOString(),
          }
        : current
    );
    setToast('Store verified successfully.');
  };

  const handleResyncCatalog = async () => {
    if (!apiKey) return;
    const response = await fetch(dashboardApiPath('account/store/resync'), {
      method: 'POST',
    }).catch(() => null);

    const payload = (await response?.json().catch(() => null)) as {
      error?: string;
      message?: string;
      syncedCount?: number;
      skippedCount?: number;
    } | null;
    if (!response?.ok || !payload || 'error' in payload) {
      setToast(getApiErrorMessage(payload, 'Catalog sync did not finish. Check the latest product status before retrying.', response?.status), 'error');
      return;
    }

    setProfile(current => current ? { ...current, catalogLastSyncStatus: 'Queued' } : current);
    setUsage(current => current ? { ...current, catalogLastSyncStatus: 'Queued' } : current);
    setToast('Catalog sync queued. Refresh Settings to see the result.');

  };

  const handleRequestEmailChange = async () => {
    if (!apiKey || !newEmail.trim()) {
      setToast('Enter the new email address first.', 'error');
      return;
    }

    const response = await fetch(dashboardApiPath('account/email/request-change'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ newEmail })
    }).catch(() => null);

    const payload = (await response?.json().catch(() => null)) as {
      error?: string;
      debugCurrentEmailOtp?: string;
      debugNewEmailOtp?: string;
    } | null;
    if (!response?.ok || !payload || 'error' in payload) {
      setToast(getApiErrorMessage(payload, 'We could not request verification codes. Please wait and try again.', response?.status), 'error');
      return;
    }

    setEmailOtpRequested(true);
    setToast('Check the current and new email inboxes for their latest verification codes.', 'info');
  };

  const handleVerifyEmailChange = async () => {
    if (!apiKey) return;

    const response = await fetch(dashboardApiPath('account/email/verify-change'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        newEmail,
        currentEmailOtp,
        newEmailOtp
    })
    }).catch(() => null);

    const payload = (await response?.json().catch(() => null)) as { error?: string; email?: string } | null;
    if (!response?.ok || !payload || 'error' in payload) {
      setToast(getApiErrorMessage(payload, 'Email change could not be confirmed. Check both latest verification codes.', response?.status), 'error');
      return;
    }

    const nextEmail = payload?.email || newEmail.trim().toLowerCase();
    setProfile((current) => current ? { ...current, email: nextEmail, emailVerifiedAt: new Date().toISOString() } : current);
    setUsage((current) => current ? { ...current, email: nextEmail } : current);
    setNewEmail('');
    setCurrentEmailOtp('');
    setNewEmailOtp('');
    setEmailOtpRequested(false);
    setToast('Email address updated successfully.');
  };

  if (loadError) return <LoadFailure title="Account settings are unavailable" message={loadError} />;
  if (isBootstrapping || !profile || !usage) {
    return (
      <main id="main-content" tabIndex={-1} className="flex min-h-screen items-center justify-center bg-[#f4f6f2] px-6 text-[#172019]">
        <div className="max-w-lg border-t border-black/10 py-8 text-center">
          <p className="mb-4 text-xs font-bold uppercase text-[#31725b]">Settings</p>
          <h1 className="mb-4 font-serif text-3xl">Loading your account center</h1>
          <p className="text-[#59665e]">We&apos;re checking your current session and account data.</p>
        </div>
      </main>
    );
  }

  const isQuotaExhausted = usage.quotaRemaining <= 0;

  return (
    <main id="main-content" tabIndex={-1} className={pageClass} aria-busy={actionBusy}>
      <WorkspaceHeader active="settings" onLogout={handleLogout} />
      <div className="mx-auto max-w-[1440px] px-5 py-10 sm:px-8 lg:px-12">
        <FeedbackMessage feedback={feedback} onDismiss={dismiss} />

        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-10">
          <div>
            <p className={`mb-3 text-xs font-bold uppercase ${themePreference === 'light' ? 'text-[#31725b]' : 'text-[#7fb29a]'}`}>Account settings</p>
            <h1 className={`font-serif text-4xl leading-tight ${sectionTitleClass}`}>Keep the workspace simple and launch-ready.</h1>
            <p className={`mt-3 max-w-3xl text-sm ${mutedTextClass}`}>
              Use this page for account details and store basics. Product uploads and internal previews still belong in the dashboard, where non-technical teams can validate value before technical rollout.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link prefetch={false} href="/dashboard" className="inline-flex items-center justify-center rounded-md border border-[color:var(--border-soft)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--elevated)]">
              Open Dashboard
            </Link>
            <Link href="/" className="inline-flex items-center justify-center rounded-md border border-[color:var(--border-soft)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--elevated)]">
              Back to Home
            </Link>
          </div>
        </div>

        <div className={`${cardClass} mb-8`}>
          <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_0.8fr] gap-6">
            <div>
              <p className={`mb-3 text-xs font-bold uppercase ${themePreference === 'light' ? 'text-[#31725b]' : 'text-[#7fb29a]'}`}>Fastest setup path</p>
              <h2 className={`text-2xl font-semibold ${sectionTitleClass}`}>Keep the first pass lightweight</h2>
              <p className={`mt-3 text-sm ${mutedTextClass}`}>
                Non-technical founders do not need to finish verification, feeds, and SDK setup on day one. The easiest sequence is: save your store URL here, go back to the dashboard to add a few products and garment files, then return to verification only when the preview looks right.
              </p>
            </div>
            <div className={`${panelClass} space-y-3`}>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 mt-0.5 text-[#31725b]" />
                <div>
                  <p className={`font-medium ${strongTextClass}`}>Step 1</p>
                  <p className={`text-sm ${mutedTextClass}`}>Save your store URL and preferred product import method.</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 mt-0.5 text-[#31725b]" />
                <div>
                  <p className={`font-medium ${strongTextClass}`}>Step 2</p>
                  <p className={`text-sm ${mutedTextClass}`}>Use the dashboard to upload a few product IDs and garment-only images.</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 mt-0.5 text-[#31725b]" />
                <div>
                  <p className={`font-medium ${strongTextClass}`}>Step 3</p>
                  <p className={`text-sm ${mutedTextClass}`}>Come back here for verification and live install only after you trust the preview quality.</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1.1fr_0.9fr] gap-6 mb-8">
          <div className={cardClass}>
            <div className="flex items-center gap-3 mb-4">
              <UserCircle2 className="w-6 h-6 text-[#31725b]" />
              <h2 className={`text-2xl font-semibold ${sectionTitleClass}`}>Identity and Contact</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className={`${panelClass} md:col-span-2`}>
                <CustomerId value={profile.customerId} />
              </div>
              <div className={panelClass}>
                <p className={`text-sm mb-2 ${mutedTextClass}`}>Current email</p>
                <p className={`font-medium break-all ${strongTextClass}`}>{profile.email}</p>
                <p className={`text-xs mt-2 ${mutedTextClass}`}>
                  {profile.emailVerifiedAt ? 'Verified and active' : 'Legacy account verified at next secure login'}
                </p>
              </div>
              <div className={panelClass}>
                <p className={`text-sm mb-2 ${mutedTextClass}`}>Subscription status</p>
                <p className={`font-medium capitalize ${strongTextClass}`}>{usage.subscriptionStatus?.replace(/_/g, ' ') || 'Unavailable'}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6">
              <div>
                <label htmlFor="settings-companyName" className={`block text-sm font-medium mb-2 ${mutedTextClass}`}>Brand / Company Name</label>
                <input
                  type="text"
                  id="settings-companyName" value={companyName}
                  onChange={(event) => setCompanyName(event.target.value)}
                  className={`w-full rounded-md border px-4 py-3 ${themePreference === 'light' ? 'border-slate-300 bg-white text-slate-950' : 'border-white/[0.08] bg-black/20 text-white'}`}
                  placeholder="Your brand name"
                />
              </div>
              <div>
                <label htmlFor="settings-mobileNumber" className={`block text-sm font-medium mb-2 ${mutedTextClass}`}>Mobile Number (optional)</label>
                <div className="relative">
                  <Phone className={`absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 ${themePreference === 'light' ? 'text-slate-400' : 'text-gray-500'}`} />
                  <input
                    type="tel"
                    id="settings-mobileNumber" value={mobileNumber}
                    onChange={(event) => setMobileNumber(event.target.value)}
                    className={`w-full rounded-md border pl-11 pr-4 py-3 ${themePreference === 'light' ? 'border-slate-300 bg-white text-slate-950' : 'border-white/[0.08] bg-black/20 text-white'}`}
                    placeholder="+91 98765 43210"
                  />
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void runAction(handleSaveProfile)} disabled={actionBusy}
              className="mt-6 inline-flex items-center gap-2 rounded-md bg-[#183f32] px-5 py-3 text-sm font-semibold text-white hover:opacity-90"
            >
              <CheckCircle2 className="w-4 h-4" />
              Save Profile Details
            </button>
          </div>

          <div className={cardClass}>
            <div className="flex items-center gap-3 mb-4">
              <Settings2 className="w-6 h-6 text-[#31725b]" />
              <h2 className={`text-2xl font-semibold ${sectionTitleClass}`}>Appearance</h2>
            </div>
            <p className={`text-sm mb-5 ${mutedTextClass}`}>
              Choose the account theme you want to use while managing DrapixAI. The preference is saved to your account and this browser.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                aria-pressed={themePreference === 'dark'}
                onClick={() => {
                  setThemePreference('dark');
                  applyTheme('dark');
                }}
                className={`rounded-md border px-4 py-4 text-left transition-colors ${
                  themePreference === 'dark'
                    ? 'border-[#77a08b] bg-[#1b251e]'
                    : 'border-black/15 bg-white'
                }`}
              >
                <MoonStar className="w-5 h-5 text-[#31725b] mb-3" />
                <p className={`font-semibold ${sectionTitleClass}`}>Dark Mode</p>
                <p className={`text-sm mt-1 ${mutedTextClass}`}>A restrained option for lower-light workspaces.</p>
              </button>
              <button
                type="button"
                aria-pressed={themePreference === 'light'}
                onClick={() => {
                  setThemePreference('light');
                  applyTheme('light');
                }}
                className={`rounded-md border px-4 py-4 text-left transition-colors ${
                  themePreference === 'light'
                    ? 'border-[#77a08b] bg-[#e8f0eb]'
                    : 'border-white/15 bg-[#101712]'
                }`}
              >
                <SunMedium className="w-5 h-5 text-amber-400 mb-3" />
                <p className={`font-semibold ${sectionTitleClass}`}>Light Mode</p>
                <p className={`text-sm mt-1 ${mutedTextClass}`}>Recommended for product review and account work.</p>
              </button>
            </div>
            <button
              type="button"
              onClick={() => void runAction(handleSaveProfile)} disabled={actionBusy}
              className="mt-6 inline-flex items-center gap-2 rounded-md border border-[color:var(--border-soft)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--elevated)]"
            >
              Save Theme Preference
            </button>
          </div>
        </div>

        <MerchantAuthenticator email={profile.email} />
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_1fr] gap-6 mb-8">
          <div className={cardClass}>
            <div className="flex items-center gap-3 mb-4">
              <Shield className="w-6 h-6 text-emerald-400" />
              <h2 className={`text-2xl font-semibold ${sectionTitleClass}`}>Change Password</h2>
            </div>
            <div className="space-y-4">
              <input
                type="password"
                aria-label="Current password" autoComplete="current-password" value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                className={`w-full rounded-md border px-4 py-3 ${themePreference === 'light' ? 'border-slate-300 bg-white text-slate-950' : 'border-white/[0.08] bg-black/20 text-white'}`}
                placeholder="Current password"
              />
              <input
                type="password"
                aria-label="New password" autoComplete="new-password" value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                className={`w-full rounded-md border px-4 py-3 ${themePreference === 'light' ? 'border-slate-300 bg-white text-slate-950' : 'border-white/[0.08] bg-black/20 text-white'}`}
                placeholder="New password"
              />
              <input
                type="password"
                aria-label="Confirm new password" autoComplete="new-password" value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className={`w-full rounded-md border px-4 py-3 ${themePreference === 'light' ? 'border-slate-300 bg-white text-slate-950' : 'border-white/[0.08] bg-black/20 text-white'}`}
                placeholder="Confirm new password"
              />
            </div>
            <button
              type="button"
              onClick={() => void runAction(handlePasswordChange)} disabled={actionBusy}
              className="mt-6 inline-flex items-center gap-2 rounded-md bg-[#183f32] px-5 py-3 text-sm font-semibold text-white hover:opacity-90"
            >
              Update Password
            </button>
          </div>

          <div className={cardClass}>
            <div className="flex items-center gap-3 mb-4">
              <Mail className="w-6 h-6 text-[#31725b]" />
              <h2 className={`text-2xl font-semibold ${sectionTitleClass}`}>Change Email</h2>
            </div>
            <p className={`text-sm mb-5 ${mutedTextClass}`}>
              To protect ownership, changing the account email requires OTP verification on both the current email and the new email.
            </p>
            <input
              type="email"
              aria-label="New email address" autoComplete="email" value={newEmail}
              onChange={(event) => setNewEmail(event.target.value)}
              className={`w-full rounded-md border px-4 py-3 ${themePreference === 'light' ? 'border-slate-300 bg-white text-slate-950' : 'border-white/[0.08] bg-black/20 text-white'}`}
              placeholder="New email address"
            />
            <div className="flex flex-wrap gap-3 mt-4">
              <button
                type="button"
                onClick={() => void runAction(handleRequestEmailChange)} disabled={actionBusy}
                className={`inline-flex items-center gap-2 rounded-md border border-[#77a08b] px-4 py-2 text-sm hover:bg-white/[0.05] transition-colors ${strongTextClass}`}
              >
                Send OTPs
              </button>
              {emailOtpRequested ? (
                <span className={`text-xs self-center ${mutedTextClass}`}>Both email addresses should now have a 6-digit code.</span>
              ) : null}
            </div>

            {emailOtpRequested ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-5">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  aria-label="Code sent to current email" autoComplete="one-time-code" value={currentEmailOtp}
                  onChange={(event) => setCurrentEmailOtp(event.target.value)}
                  className={`w-full rounded-md border px-4 py-3 ${themePreference === 'light' ? 'border-slate-300 bg-white text-slate-950' : 'border-white/[0.08] bg-black/20 text-white'}`}
                  placeholder="OTP sent to current email"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  aria-label="Code sent to new email" autoComplete="one-time-code" value={newEmailOtp}
                  onChange={(event) => setNewEmailOtp(event.target.value)}
                  className={`w-full rounded-md border px-4 py-3 ${themePreference === 'light' ? 'border-slate-300 bg-white text-slate-950' : 'border-white/[0.08] bg-black/20 text-white'}`}
                  placeholder="OTP sent to new email"
                />
                <button
                  type="button"
                  onClick={() => void runAction(handleVerifyEmailChange)} disabled={actionBusy}
                  className="inline-flex items-center justify-center gap-2 rounded-md bg-[#183f32] px-5 py-3 text-sm font-semibold text-white hover:opacity-90"
                >
                  Verify and Change Email
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_1fr] gap-6">
          <div id="store-basics" className={cardClass}>
            <div className="flex items-center gap-3 mb-4">
              <Store className={`w-6 h-6 ${usage.storeConnected ? 'text-emerald-400' : 'text-amber-300'}`} />
              <h2 className={`text-2xl font-semibold ${sectionTitleClass}`}>Store basics</h2>
            </div>
            <div className={panelClass}>
              <p className={`text-sm mb-2 ${mutedTextClass}`}>Current progress</p>
              <p className={`font-medium ${strongTextClass}`}>
                {profile.storeVerified ? 'Verified and connected' : profile.connectedShopifyDomain ? `Shopify connected · ${profile.connectedShopifyDomain}` : profile.domain && profile.domain !== '*' ? 'Domain saved, verification pending' : 'Not connected yet'}
              </p>
              <p className={`text-sm mt-2 ${mutedTextClass}`}>
                {profile.domain && profile.domain !== '*' ? profile.domain : 'No store URL has been saved yet.'}
              </p>
            </div>
            <div className={`${panelClass} mt-4 space-y-4`}>
              <div>
                <label htmlFor="settings-storeDomain" className={`block text-sm font-medium mb-2 ${mutedTextClass}`}>Store URL or domain</label>
                <input
                  type="text"
                  id="settings-storeDomain" value={storeDomain}
                  onChange={(event) => setStoreDomain(event.target.value)}
                  className={`w-full rounded-md border px-4 py-3 ${themePreference === 'light' ? 'border-slate-300 bg-white text-slate-950' : 'border-white/[0.08] bg-black/20 text-white'}`}
                  placeholder="store.yourbrand.com"
                />
              </div>
              <div>
                <label htmlFor="settings-storeSyncSource" className={`block text-sm font-medium mb-2 ${mutedTextClass}`}>How do you want to add products first?</label>
                <select
                  id="settings-storeSyncSource" value={storeSyncSource}
                  onChange={(event) => setStoreSyncSource(event.target.value as 'manual' | 'feed_url' | 'shopify' | 'woocommerce')}
                  className={`w-full rounded-md border px-4 py-3 ${themePreference === 'light' ? 'border-slate-300 bg-white text-slate-950' : 'border-white/[0.08] bg-black/20 text-white'}`}
                >
                  <option value="manual">I will add a few products in the dashboard</option>
                  <option value="feed_url">I already have a product feed URL</option>
                  <option value="shopify">Connect through the Shopify app</option>
                  <option value="woocommerce">I want WooCommerce later</option>
                </select>
              </div>
              {storeSyncSource === 'feed_url' ? (
                <div>
                  <label htmlFor="settings-storeFeedUrl" className={`block text-sm font-medium mb-2 ${mutedTextClass}`}>Product feed URL</label>
                  <input
                    type="url"
                    id="settings-storeFeedUrl" value={storeFeedUrl}
                    onChange={(event) => setStoreFeedUrl(event.target.value)}
                    className={`w-full rounded-md border px-4 py-3 ${themePreference === 'light' ? 'border-slate-300 bg-white text-slate-950' : 'border-white/[0.08] bg-black/20 text-white'}`}
                    placeholder="https://yourbrand.com/products-feed.csv"
                  />
                </div>
              ) : (
                <p className={`text-sm ${mutedTextClass}`}>
                  {storeSyncSource === 'shopify'
                    ? 'Use the Shopify-native install from the SDK setup page. Products and variants sync automatically; eligible base-product images are prepared and held for review before publishing.'
                    : 'Manual dashboard import and feed URL import remain available. WooCommerce native installation is not part of the current launch scope.'}
                </p>
              )}
              <div className={`${themePreference === 'light' ? 'border-sky-100 bg-sky-50/70' : 'border-[#77a08b] bg-[#1b251e]'} rounded-md border p-4`}>
                <p className={`text-sm font-medium mb-2 ${strongTextClass}`}>Recommended order</p>
                <ol className={`space-y-2 text-sm list-decimal pl-5 ${mutedTextClass}`}>
                  <li>Save the storefront domain and choose the easiest product import path.</li>
                  <li>Go back to the dashboard and test a few product IDs plus clean garment images.</li>
                  <li>Only after the preview looks right, return here to verify the domain and complete live setup.</li>
                </ol>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void runAction(handleSaveStoreConnection)} disabled={actionBusy}
                  className="inline-flex items-center gap-2 rounded-md bg-[#183f32] px-5 py-3 text-sm font-semibold text-white hover:opacity-90"
                >
                  Save Basics
                </button>
                <button
                  type="button"
                  onClick={() => void runAction(handleVerifyStore)} disabled={actionBusy}
                  className={`inline-flex items-center gap-2 rounded-md border border-[#77a08b] px-4 py-2 text-sm hover:bg-white/[0.05] transition-colors ${strongTextClass}`}
                >
                  Verify Store
                </button>
                {storeSyncSource === 'feed_url' ? (
                  <button
                    type="button"
                    onClick={() => void runAction(handleResyncCatalog)} disabled={actionBusy}
                    className="inline-flex items-center gap-2 rounded-md border border-[color:var(--border-soft)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--elevated)]"
                  >
                    Refresh Product List
                  </button>
                ) : null}
              </div>
            </div>
            <div className={`${panelClass} mt-4`}>
              <p className={`text-sm mb-2 ${mutedTextClass}`}>Verification meta tag</p>
              <p className={`text-sm mb-3 ${mutedTextClass}`}>
                Add this tag inside the &lt;head&gt; of the saved domain’s HTTPS homepage, publish it, then verify here. Use the final domain without redirects. A connected Shopify store already has its own proof.
              </p>
              <p className={`font-mono text-xs break-all ${strongTextClass}`}>{verificationMetaTag || 'Save store settings to generate the verification tag.'}</p>
              <div className="flex flex-wrap gap-3 mt-3">
                <button
                  type="button"
                  onClick={() => runAction(async () => { await copyText(verificationMetaTag); setToast('Verification meta tag copied.', 'success'); })}
                  className="inline-flex items-center gap-2 rounded-md border border-[color:var(--border-soft)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--elevated)]"
                  disabled={!verificationMetaTag}
                >
                  <Copy className="w-4 h-4" />
                  Copy Meta Tag
                </button>
                {profile.storeVerifiedAt ? (
                  <span className={`text-xs self-center ${mutedTextClass}`}>
                    Verified on {new Date(profile.storeVerifiedAt).toLocaleString()}
                  </span>
                ) : null}
              </div>
            </div>
            <div className={`${panelClass} mt-4`}>
              <p className={`text-sm mb-2 ${mutedTextClass}`}>Catalog sync status</p>
              <p className={`font-medium ${strongTextClass}`}>{profile.catalogLastSyncStatus?.startsWith('FEED_QUEUED:') ? 'Queued' : profile.catalogLastSyncStatus || 'No catalog sync has run yet.'}</p>
              <p className={`text-sm mt-2 ${mutedTextClass}`}>
                {profile.catalogLastSyncedAt ? `Last synced on ${new Date(profile.catalogLastSyncedAt).toLocaleString()}` : 'Sync your feed to refresh products in supported categories. To add products manually, open the dashboard.'}
              </p>
            </div>
            <div className={`${panelClass} mt-4`}>
              <p id="server-key" className={`text-sm mb-2 ${mutedTextClass}`}>Server API key</p>
              <p className={`font-mono text-sm break-all ${strongTextClass}`}>
                {encryptedKey || (storefrontKeyExists ? 'Active storefront key hidden' : 'No storefront key created')}
              </p>
              <p className={`text-xs mt-2 ${mutedTextClass}`}>The encrypted key can be opened with the private key on your server.</p>
              <details className="mt-3"><summary>How to provision a server key</summary>
                <p>On your server, in a private directory, generate a new key pair. Paste the contents of public.pem below.</p>
                <pre className="overflow-x-auto">{'umask 077\nopenssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out private.pem\nopenssl pkey -in private.pem -pubout -out public.pem'}</pre>
                <p>Save the encrypted value from this page as sealed.txt on your server. Decrypt it into a private file and import that file into your secret manager as DRAPIXAI_SERVER_KEY.</p>
                <pre className="overflow-x-auto">{'umask 077\nopenssl base64 -d -A -in sealed.txt -out sealed.bin\nopenssl pkeyutl -decrypt -inkey private.pem -in sealed.bin -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -pkeyopt rsa_mgf1_md:sha256 -out storefront.key'}</pre>
              </details>
              <label className="mt-3 block text-sm">Server RSA public key (public.pem)
                <textarea className="block w-full rounded border p-2" value={wrappingPublicKey} maxLength={2048}
                  autoComplete="off" spellCheck={false} onChange={e => setWrappingPublicKey(e.target.value)} />
              </label>
              <label className="mt-3 block text-sm">Authenticator or recovery code (if enabled)
                <input className="mt-1 block rounded border bg-transparent p-2" autoComplete="one-time-code" spellCheck={false}
                  maxLength={48} value={keyFactor} onChange={e => setKeyFactor(e.target.value)} />
              </label>
            </div>
            <div className="flex flex-wrap gap-3 mt-4">
              <button
                type="button"
                onClick={() => runAction(async () => { await copyText(encryptedKey); setToast('Encrypted key copied.', 'success'); })}
                disabled={!encryptedKey}
                className="inline-flex items-center gap-2 rounded-md border border-[color:var(--border-soft)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--elevated)]"
              >
                <Copy className="w-4 h-4" />
                Copy encrypted key
              </button>
              {usage.planType !== 'api_metered' && <button
                type="button"
                onClick={() => void runAction(() => manageApiKey('rotate'))} disabled={actionBusy || !wrappingPublicKey.trim().startsWith('-----BEGIN PUBLIC KEY-----')}
                className={`inline-flex items-center gap-2 rounded-md border border-[#77a08b] px-4 py-2 text-sm hover:bg-white/[0.05] transition-colors ${strongTextClass}`}
              >
                <KeyRound className="w-4 h-4" />
                {storefrontKeyExists ? 'Rotate Key' : 'Create Key'}
              </button>}
              {storefrontKeyExists && <button type="button" disabled={actionBusy} onClick={() => void runAction(() => manageApiKey('revoke'))}
                className="rounded border px-4 py-2 text-sm">Revoke key</button>}
              <Link prefetch={false} href="/dashboard" className="inline-flex items-center gap-2 rounded-md border border-[color:var(--border-soft)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--elevated)]">
                <Store className="w-4 h-4" />
                Back to Dashboard
              </Link>
              <Link href="/help" className="inline-flex items-center gap-2 rounded-md border border-[color:var(--border-soft)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--elevated)]">
                Full Help
              </Link>
            </div>
            {usage.planType === 'api_metered' && <DeveloperKeys publicKey={wrappingPublicKey} factor={keyFactor}
              onChange={value => { setKeyFactor(''); if (value) setEncryptedKey(value); }} />}
          </div>

          <div className={cardClass}>
            <div className="flex items-center gap-3 mb-4">
              <CreditCard className="w-6 h-6 text-[#31725b]" />
              <h2 className={`text-2xl font-semibold ${sectionTitleClass}`}>Commercial Access</h2>
            </div>
            {usage.planType === 'api_metered' ? (
              <div className={panelClass}>
                <h3 className={strongTextClass}>API billing</h3>
                <p className={`my-3 text-sm ${mutedTextClass}`}>Each key has its own monthly spending limit. Prepaid keys share one wallet. Pending try-ons reserve funds until delivery is confirmed or the reservation is released.</p>
                <Link prefetch={false} href="/subscription" className="underline underline-offset-4">Review API usage and bills</Link>
              </div>
            ) : <>
            {isQuotaExhausted ? (
              <div className={`${panelClass} space-y-2 border-rose-400/30 bg-rose-500/10`}>
                <p className={`text-sm font-semibold ${themePreference === 'light' ? 'text-rose-700' : 'text-rose-200'}`}>Plan limit reached</p>
                <p className={`text-sm ${themePreference === 'light' ? 'text-rose-900' : 'text-rose-100'}`}>
                  Try-ons pause when your allowance runs out. Check your next renewal date in Subscription. Your store stays open without automatic overage charges.
                </p>
              </div>
            ) : null}
            <div className={`${panelClass} space-y-2`}>
              <p className={`text-sm ${mutedTextClass}`}>Current plan</p>
              <p className={`text-lg font-semibold ${strongTextClass}`}>{usage.planName}</p>
              {usage.selectedPlanName ? (
                <p className={`text-sm ${mutedTextClass}`}>Selected plan after trial: {usage.selectedPlanName}</p>
              ) : null}
              <p className={`text-sm ${mutedTextClass}`}>Quota remaining this period: {usage.quotaRemaining}</p>
            </div>
            <div className={`${panelClass} mt-4 space-y-2`}>
              <p className={`text-sm ${mutedTextClass}`}>Before inviting shoppers</p>
              <p className={`text-sm ${strongTextClass}`}>Verify your store and review a private preview with your team first.</p>
              <p className={`text-sm ${mutedTextClass}`}>Pilot access is by invitation. Saving a preference doesn’t start a subscription or a paid trial.</p>
            </div>
            <div className="flex flex-wrap gap-3 mt-4">
              <Link prefetch={false} href="/subscription" className="inline-flex items-center gap-2 rounded-md border border-[color:var(--border-soft)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--elevated)]">
                Open Subscription
              </Link>
              <Link href="/pricing" className={`inline-flex items-center gap-2 rounded-md border border-[#77a08b] px-4 py-2 text-sm hover:bg-white/[0.05] transition-colors ${strongTextClass}`}>
                Compare plans
              </Link>
              {isQuotaExhausted ? (
                <a
                  href="mailto:support@drapixai.com?subject=DrapixAI%20Quota%20Upgrade"
                  className="inline-flex items-center gap-2 rounded-md border border-rose-400/30 px-4 py-2 text-sm text-rose-100 hover:bg-rose-400/10 transition-colors"
                >
                  <Mail className="w-4 h-4" />
                  Contact Sales
                </a>
              ) : null}
            </div>
            </>}
          </div>
        </div>
      </div>
    </main>
  );
}
