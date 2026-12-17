'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useReportWebVitals } from 'next/web-vitals';
import { readPrivacyPreferences, subscribeToPrivacyChanges } from '@/app/lib/privacy-preferences';
import { PUBLIC_API_BASE_URL } from '@/app/lib/public-env';

function MeasureHomeVisit() {
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const report = useCallback<Parameters<typeof useReportWebVitals>[0]>((metric) => {
    if (!active.current || location.pathname !== '/' || !readPrivacyPreferences()?.performance) return;
    if (!['LCP', 'CLS', 'INP'].includes(metric.name) || !('rating' in metric)) return;
    void fetch(PUBLIC_API_BASE_URL + '/performance/home', {
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' }, keepalive: true,
      signal: AbortSignal.timeout(4000),
      body: JSON.stringify({ metric: metric.name, rating: metric.rating, consent: true }),
    }).catch(() => undefined);
  }, []);
  useReportWebVitals(report);
  return null;
}

export default function HomePerformance() {
  const pathname = usePathname();
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    // Start only for a fresh homepage document with a pre-existing opt-in.
    if (location.pathname !== '/' || !readPrivacyPreferences()?.performance) return;
    setEnabled(true);
    return subscribeToPrivacyChanges(() => {
      if (!readPrivacyPreferences()?.performance) setEnabled(false);
    });
  }, []);
  useEffect(() => { if (pathname !== '/') setEnabled(false); }, [pathname]);
  return enabled && pathname === '/' ? <MeasureHomeVisit /> : null;
}
