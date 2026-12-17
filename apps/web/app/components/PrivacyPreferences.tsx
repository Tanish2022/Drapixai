'use client';

import Link from 'next/link';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  clearAnalyticsIdentifier, readPrivacyPreferences, savePrivacyPreferences, subscribeToPrivacyChanges,
} from '@/app/lib/privacy-preferences';

const choiceClass = 'min-h-11 border border-[#183f32] bg-white px-2 py-2 text-sm font-semibold text-[#183f32] hover:bg-[#edf3ee] sm:px-4';

// Keep one control and one consent state as visitors move between marketing
// pages with a footer and account pages without one.
const FooterSlot = createContext<(node: HTMLSpanElement | null) => void>(() => {});

export function CookiePreferencesSlot() {
  const setSlot = useContext(FooterSlot);
  return <span ref={setSlot} className="inline-flex" />;
}

export default function PrivacyPreferences({ children }: { children: ReactNode }) {
  const [footer, setFooter] = useState<HTMLSpanElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [customize, setCustomize] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [performance, setPerformance] = useState(false);
  const [status, setStatus] = useState('');
  const [openRequest, setOpenRequest] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!openRequest) return;
    headingRef.current?.focus();
    headingRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [openRequest]);

  useEffect(() => {
    const sync = () => {
      const preferences = readPrivacyPreferences();
      if (!preferences?.analytics) clearAnalyticsIdentifier();
      setAnalytics(preferences?.analytics === true);
      setPerformance(preferences?.performance === true);
      setVisible(!preferences);
    };
    sync();
    return subscribeToPrivacyChanges(sync);
  }, []);

  const openPreferences = () => {
    setAnalytics(readPrivacyPreferences()?.analytics === true);
    setPerformance(readPrivacyPreferences()?.performance === true);
    setCustomize(true);
    setVisible(true);
    setStatus('');
    setOpenRequest((request) => request + 1);
  };

  const save = (allowAnalytics: boolean, allowPerformance = false) => {
    const saved = savePrivacyPreferences(allowAnalytics, allowPerformance);
    setVisible(false);
    setCustomize(false);
    // An initial banner choice must not jump the reader to the footer.
    if (openRequest) triggerRef.current?.focus();
    setOpenRequest(0);
    setStatus(saved ? 'Cookie preferences saved.' : 'Preferences could not be saved in this browser. Optional analytics remains off.');
  };

  const trigger = (
    <button ref={triggerRef} type="button" onClick={openPreferences} className={footer
      ? 'inline-flex min-h-10 items-center text-[#bdc7bf] hover:text-white'
      : 'relative mx-5 my-3 inline-flex min-h-11 items-center border border-[#183f32] bg-[#fbfcf9] px-3 py-2 text-sm font-semibold text-[#183f32] shadow-sm'}>
      Cookie preferences
    </button>
  );
  return <>
    {visible ? <section aria-labelledby="privacy-preferences-heading" className="relative z-[80] border-b border-[#183f32] bg-[#fbfcf9] px-4 py-3 text-[#172019] sm:px-8 lg:px-12">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 ref={headingRef} tabIndex={-1} id="privacy-preferences-heading" className="text-base font-semibold">Your privacy choices</h2>
        <Link href="/cookies" className="inline-flex min-h-11 items-center text-sm font-semibold underline">Cookie notice</Link>
      </div>
      <p className="max-w-4xl text-sm leading-5">We use essential cookies for security and sign-in. With your permission, analytics uses a visitor ID to measure page views and clicks. Change your choice anytime.</p>
      {customize ? <fieldset className="my-3 border border-[#65786b] p-3">
        <legend className="px-1 font-semibold">Optional storage</legend>
        <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={analytics} onChange={(event) => setAnalytics(event.target.checked)} className="h-5 w-5 accent-[#183f32]" />Website analytics</label>
        <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={performance} onChange={event => setPerformance(event.target.checked)} className="h-5 w-5 accent-[#183f32]" />Measure homepage speed on future visits</label>
        <p className="text-sm leading-6">Necessary storage is always active. External demo video loads only when you choose to load it.</p>
      </fieldset> : null}
      <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-3">
        <button type="button" onClick={() => save(false)} className={choiceClass}>Reject optional</button>
        <button type="button" onClick={() => save(true)} className={choiceClass}>Accept analytics</button>
        {customize ? <button type="button" onClick={() => save(analytics, performance)} className={`col-span-2 ${choiceClass}`}>Save choices</button> : <button type="button" onClick={() => setCustomize(true)} className={`col-span-2 ${choiceClass}`}>Customize</button>}
      </div>
    </section> : null}
    <p role="status" className="sr-only">{status}</p>
    <FooterSlot.Provider value={setFooter}>{children}</FooterSlot.Provider>
    {/* Keep the mobile fallback after the page so moving it into the footer
        during hydration cannot shift the navigation under a visitor's tap. */}
    {footer ? createPortal(trigger, footer) : trigger}
  </>;
}
