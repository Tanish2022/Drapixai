'use client';

import { useEffect, useState } from 'react';
import { getProviders, signIn } from 'next-auth/react';
import { trackEvent } from '@/app/lib/analytics';

export default function GoogleSignIn({ nextPath, disabled = false, login = false }: {
  nextPath: string;
  disabled?: boolean;
  login?: boolean;
}) {
  const [available, setAvailable] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void getProviders().then(providers => {
      if (active) setAvailable(providers?.google?.id === 'google');
    }).catch(() => {});
    const reset = () => setPending(false);
    window.addEventListener('pageshow', reset);
    return () => { active = false; window.removeEventListener('pageshow', reset); };
  }, []);
  if (!available) return null;

  async function start() {
    setPending(true);
    setFailed(false);
    try {
      if (login) trackEvent('cta_click', { metadata: { target: 'google_login' } });
      await signIn('google', { callbackUrl: '/auth/terms?next=' + encodeURIComponent(nextPath) });
    } catch {
      setFailed(true);
      setPending(false);
    }
  }

  return <div className="mt-5">
    <button type="button" disabled={disabled || pending} onClick={start}
      className="flex h-12 w-full items-center justify-center gap-3 border border-black/15 bg-white text-sm font-bold text-[#172019] hover:bg-[#f1f4f0] disabled:cursor-not-allowed disabled:opacity-50">
      <svg aria-hidden="true" viewBox="0 0 48 48" className="h-5 w-5">
        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
        <path fill="#FBBC05" d="M10.53 28.59a14.3 14.3 0 0 1 0-9.18l-7.98-6.19a24 24 0 0 0 0 21.56z"/>
        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.73-6c-2.15 1.45-4.92 2.3-8.18 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
      </svg>
      {pending ? 'Opening Google…' : 'Continue with Google'}
    </button>
    {failed && <p role="alert" className="mt-2 text-sm">Google sign-in could not start. Try again or continue with email.</p>}
  </div>;
}
