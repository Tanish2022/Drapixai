'use client';

import { SessionProvider, useSession } from 'next-auth/react';
import { useEffect } from 'react';
import HomePerformance from './components/HomePerformance';
import SiteAnalytics from './components/SiteAnalytics';
import PrivacyPreferences from './components/PrivacyPreferences';

const THEME_STORAGE_KEY = 'drapixai-theme';

function ThemeSync() {
  useEffect(() => {
    const applyTheme = (theme: string) => {
      document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
    };

    let storedTheme = 'dark';
    try { storedTheme = localStorage.getItem(THEME_STORAGE_KEY) || 'dark'; } catch { /* Optional preference storage may be blocked. */ }
    applyTheme(storedTheme);
  }, []);

  return null;
}

function SessionSync() {
  const { status } = useSession();
  useEffect(() => {
    // The terms page validates and binds the session itself. A parallel bridge
    // response here can race its cookie update or retry a pending logout twice.
    if (status === 'authenticated' && window.location.pathname !== '/auth/terms') {
      fetch('/api/dashboard/oauth-session', { method: 'POST' }).catch(() => undefined);
    }
  }, [status]);
  return null;
}

export default function Providers({ children, hasOAuthCookie }: { children: React.ReactNode; hasOAuthCookie: boolean }) {
  return (
    <SessionProvider session={hasOAuthCookie ? undefined : null}>
      <ThemeSync />
      <SiteAnalytics />
      <HomePerformance />
      <SessionSync />
      <PrivacyPreferences>{children}</PrivacyPreferences>
    </SessionProvider>
  );
}
