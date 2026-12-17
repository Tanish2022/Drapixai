'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import { createContext, useContext, type ReactNode, useEffect, useRef, useState } from 'react';
import { trialDetailsUrl } from '@/app/lib/trial-offer';
import BrandLogo from './BrandLogo';
import { getSdkScriptUrl } from '@/app/lib/public-env';
import { ArrowRight, BarChart3, Check, ChevronDown, CreditCard, LogOut, Menu, Settings2, UserCircle2, X } from 'lucide-react';

const DashboardAccess = createContext(false);

export function HomeSdkScriptUrl() {
  const [url, setUrl] = useState(process.env.NEXT_PUBLIC_WEB_BASE_URL
    ? process.env.NEXT_PUBLIC_WEB_BASE_URL.replace(/\/+$/, '') + '/sdk.js' : '/sdk.js');
  useEffect(() => { setUrl(getSdkScriptUrl()); }, []);
  return <>{url}</>;
}

export function HomeAction({ signedIn, guest, guestHref = trialDetailsUrl, className }: { signedIn: string; guest: string; guestHref?: string; className: string }) {
  const hasAccess = useContext(DashboardAccess);
  // Guest actions target sections in another document. Let the browser
  // navigate to the fragment even during hydration on slow phones.
  if (!hasAccess) return <a href={guestHref} className={className}>
    {guest} <ArrowRight className="h-4 w-4" />
  </a>;
  return <Link prefetch={false} href="/dashboard" className={className}>
    {signedIn} <ArrowRight className="h-4 w-4" />
  </Link>;
}

export default function HomeNavigation({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { data: session, status: sessionStatus } = useSession();
  const [hasDashboardAccess, setHasDashboardAccess] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const [profileOpen, setProfileOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuReady, setMenuReady] = useState(false);
  const [profileName, setProfileName] = useState('Profile');
  const [profileSubtitle, setProfileSubtitle] = useState('Manage your account, plan, and dashboard access.');
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileToggle = useRef<HTMLButtonElement>(null);

  const sessionName = session?.user?.name;
  const sessionEmail = session?.user?.email;
  useEffect(() => {
    const sessionUserName = (sessionName || '').trim();
    const sessionUserEmail = (sessionEmail || '').trim();

    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    const loadProfileSummary = async () => {
      try {
        const response = await fetch('/api/dashboard/proxy/analytics/identity', { cache: 'no-store', referrerPolicy: 'same-origin', signal });
        const payload = (await response.json().catch(() => null)) as { companyName?: string | null; email?: string | null } | null;
        if (controller.signal.aborted) return;
        setProfileName(
          payload?.companyName?.trim()
          || sessionUserName
          || payload?.email?.split('@')[0]
          || sessionUserEmail.split('@')[0]
          || 'Profile'
        );
        setProfileSubtitle(payload?.email?.trim() || sessionUserEmail || 'Signed in to DrapixAI');
      } catch {
        if (controller.signal.aborted) return;
        setProfileName(sessionUserName || sessionUserEmail.split('@')[0] || 'Profile');
        setProfileSubtitle(sessionUserEmail || 'Signed in to DrapixAI');
      }
    };

    if (sessionStatus === 'loading') return;

    let active = true;
    fetch('/api/dashboard/session', { cache: 'no-store', referrerPolicy: 'same-origin', signal })
      .then((response) => {
        if (!active) return;
        setHasDashboardAccess(response.ok);
        if (response.ok) void loadProfileSummary();
      })
      .catch(() => {
        if (active) setHasDashboardAccess(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [sessionName, sessionEmail, sessionStatus]);

  useEffect(() => {
    setMenuReady(true);
    const handlePointerDown = (event: MouseEvent) => {
      if (!profileMenuRef.current?.contains(event.target as Node)) setProfileOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  const handleLogout = async () => {
    setLogoutError('');
    try {
      const result = await fetch('/api/dashboard/session', { method: 'DELETE', signal: AbortSignal.timeout(15000) });
      if (!result.ok) throw new Error('SIGN_OUT_PENDING');
      await signOut({ redirect: false });
      setHasDashboardAccess(false);
      setProfileOpen(false);
      router.push('/');
    } catch {
      setLogoutError('We could not confirm sign-out. Check your connection and try again.');
    }
  };

  const showDashboardCta = hasDashboardAccess || sessionStatus === 'authenticated';

  return (
    <DashboardAccess.Provider value={showDashboardCta}>
      <header className="sticky top-0 z-50 border-b border-black/10 bg-[#fbfcf9]"
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            setMobileOpen(false);
            setProfileOpen(false);
          }
        }}
        onKeyDown={event => {
          if (event.key !== 'Escape') return;
          if (mobileOpen) mobileToggle.current?.focus();
          if (profileOpen) profileMenuRef.current?.querySelector('button')?.focus();
          setMobileOpen(false);
          setProfileOpen(false);
        }}>
        <div className="mx-auto flex h-20 max-w-[1440px] items-center justify-between px-5 sm:px-8 lg:px-12">
          <Link href="/" className="flex items-center" aria-label="DrapixAI home">
            <BrandLogo />
          </Link>

          <nav className="hidden items-center gap-8 lg:flex" aria-label="Primary navigation">
            <Link href="/demo" className="text-sm font-medium text-[#4f5a52] hover:text-[#172019]">Demo</Link>
            <Link href="/pricing" className="text-sm font-medium text-[#4f5a52] hover:text-[#172019]">Pricing</Link>
            <Link href="/docs" className="text-sm font-medium text-[#4f5a52] hover:text-[#172019]">Developers</Link>
            <Link href="/help" className="text-sm font-medium text-[#4f5a52] hover:text-[#172019]">Help</Link>
          </nav>

          <div className="hidden items-center gap-3 lg:flex">
            {hasDashboardAccess ? (
              <div className="relative" ref={profileMenuRef}>
                <button
                  type="button"
                  onClick={() => setProfileOpen((current) => !current)}
                  className="inline-flex h-11 items-center gap-2 border border-black/15 bg-white px-4 text-sm font-semibold text-[#172019] hover:border-black/30"
                  aria-expanded={profileOpen} aria-controls="home-profile-links"
                >
                  <UserCircle2 className="h-4 w-4 text-[#21634e]" />
                  {profileName}
                  <ChevronDown className={`h-4 w-4 transition-transform ${profileOpen ? 'rotate-180' : ''}`} />
                </button>
                {profileOpen ? (
                  <div id="home-profile-links" className="absolute right-0 mt-2 w-72 border border-black/10 bg-white p-3 shadow-[0_24px_70px_rgba(25,35,28,0.16)]">
                    <div className="border-b border-black/10 px-3 pb-3">
                      <p className="font-semibold text-[#172019]">{profileName}</p>
                      <p className="mt-1 break-all text-xs text-[#6a756c]">{profileSubtitle}</p>
                    </div>
                    <div className="pt-2">
                      {[
                        { href: '/dashboard', label: 'Dashboard', Icon: BarChart3 },
                        { href: '/subscription', label: 'Manage subscription', Icon: CreditCard },
                        { href: '/settings', label: 'Settings', Icon: Settings2 },
                      ].map(({ href, label, Icon }) => (
                        <Link prefetch={false} key={href} href={href} className="flex items-center gap-3 px-3 py-2.5 text-sm hover:bg-[#f1f4ef]" onClick={() => setProfileOpen(false)}>
                          <Icon className="h-4 w-4 text-[#21634e]" />
                          {label}
                        </Link>
                      ))}
                      {logoutError && <p role="alert" className="px-3 text-sm text-[#9e2e2e]">{logoutError}</p>}
                      <button type="button" onClick={handleLogout} className="flex w-full items-center gap-3 px-3 py-2.5 text-sm text-[#9e2e2e] hover:bg-[#fff1f0]">
                        <LogOut className="h-4 w-4" /> Log out
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <>
                <Link href="/auth/login" className="px-3 py-2 text-sm font-semibold text-[#344038]">Sign in</Link>
                <Link href={trialDetailsUrl} className="inline-flex h-11 items-center bg-[#183f32] px-5 text-sm font-semibold text-white hover:bg-[#245a48]">View trial details</Link>
              </>
            )}
          </div>

          <button ref={mobileToggle} disabled={!menuReady} type="button" onClick={() => setMobileOpen((current) => !current)} className="flex h-11 w-11 items-center justify-center border border-black/15 lg:hidden" aria-label={mobileOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={mobileOpen} aria-controls={mobileOpen ? 'home-mobile-navigation' : undefined}>
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {mobileOpen ? (
          <nav id="home-mobile-navigation" className="max-h-[calc(100dvh-5rem)] overflow-y-auto border-t border-black/10 bg-[#fbfcf9] px-5 py-5 lg:hidden" aria-label="Mobile navigation">
            <div className="mx-auto grid max-w-[1440px] gap-1">
              {[
                ['/demo', 'Demo'], ['/pricing', 'Pricing'], ['/docs', 'Developers'], ['/help', 'Help'], ['/trust', 'Trust Center'], ['/status', 'Status'],
              ].map(([href, label]) => (
                <Link key={href} href={href} className="border-b border-black/5 px-2 py-3 text-base font-medium" onClick={() => setMobileOpen(false)}>{label}</Link>
              ))}
              {showDashboardCta ? <>
                <Link prefetch={false} href="/settings" className="px-2 py-3 font-medium">Account settings</Link>
                <button type="button" className="px-2 py-3 text-left font-semibold text-[#94291f]" onClick={handleLogout}>Log out</button>
              </> : <Link href="/auth/login" className="px-2 py-3 font-semibold">Sign in</Link>}
              <Link prefetch={false} href={showDashboardCta ? '/dashboard' : trialDetailsUrl} className="mt-3 inline-flex h-12 items-center justify-center bg-[#183f32] px-5 font-semibold text-white" onClick={() => setMobileOpen(false)}>
                {showDashboardCta ? 'Open dashboard' : 'View trial details'}
              </Link>
            </div>
          </nav>
        ) : null}
      </header>
      {children}
    </DashboardAccess.Provider>
  );
}
