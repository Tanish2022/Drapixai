'use client';

import Link from 'next/link';
import { ArrowRight, Check, Lock, Mail } from 'lucide-react';
import { useEffect, useState } from 'react';
import GoogleSignIn from '@/app/components/GoogleSignIn';
import { trackEvent } from '@/app/lib/analytics';
import BrandLogo from '@/app/components/BrandLogo';
import FeedbackMessage from '@/app/components/FeedbackMessage';
import { requestJson, userError, errorField } from '@/app/lib/user-feedback';

function getSafeNextPath() {
  if (typeof window === 'undefined') return '/onboarding';
  const requested = new URLSearchParams(window.location.search).get('next');
  if (requested?.startsWith('/') && !requested.startsWith('//') && !/[\\\u0000-\u001f\u007f]/.test(requested)) {
    // A browser retains the section after a sign-in redirect, but the server
    // never receives it. Keep simple workspace anchors on the validated path.
    const hash = window.location.hash;
    return !requested.includes('#') && /^#[a-z][a-z0-9-]{0,64}$/.test(hash) ? requested + hash : requested;
  }
  return '/onboarding';
}

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [status, setStatus] = useState('');
  const [invalid, setInvalid] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [nextPath, setNextPath] = useState('/onboarding');

  useEffect(() => {
    setNextPath(getSafeNextPath());
    const params = new URLSearchParams(window.location.search);
    if (params.get('google') === 'email') {
      setStatus('Please use email verification to sign up with this address, or sign in with your DrapixAI password.');
    } else if (params.get('google') === 'existing') {
      setStatus('Use the original sign-in method for this workspace. If you need a password, choose Forgot password.');
    } else if (params.has('error')) {
      setStatus('Google sign-in could not be completed. Try again or sign in with email.');
    }
    if (params.get('factor') === 'required') {
      setStatus('Two-factor authentication is enabled. Use your password and an authenticator or recovery code.');
    }
  }, []);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setStatus('');
    setInvalid(undefined);
    setIsSubmitting(true);

    try {
      const data = await requestJson('/api/dashboard/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'login', email, password, ...(mfaCode ? { mfaCode } : {}) }),
      }, { context: 'login', fallback: 'Check your email and password, then try signing in again.' });
      if (data.ok !== true) throw new Error('INVALID_SESSION_RESPONSE');

      trackEvent('user_login', { metadata: { source: 'password' } });
      // Start the authenticated page with its own response headers and fresh session cookie.
      const destination = data.termsRequired ? `/auth/terms?next=${encodeURIComponent(nextPath)}` : nextPath;
      window.location.replace(window.location.origin + destination);
    } catch (error) {
      setInvalid(errorField(error));
      setStatus(userError(error, 'Sign-in did not finish. Please try again or contact support.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main id="main-content" tabIndex={-1} className="min-h-screen bg-[#fbfcf9] text-[#172019]">
      <header className="border-b border-black/10">
        <div className="mx-auto flex min-h-20 max-w-[1440px] items-center justify-between px-5 sm:px-8 lg:px-12">
          <Link href="/" className="flex items-center" aria-label="DrapixAI home">
            <BrandLogo className="h-10 w-auto sm:h-12" />
          </Link>
          <p className="text-sm text-[#68736b]"><span className="hidden sm:inline">New to DrapixAI? </span><Link href={`/auth/register?next=${encodeURIComponent(nextPath)}`} className="font-bold text-[#183f32] hover:text-[#31725b]">Create an account</Link></p>
        </div>
      </header>

      <div className="mx-auto grid min-h-[calc(100vh-5rem)] max-w-[1440px] lg:grid-cols-[0.88fr_1.12fr]">
        <section className="flex items-center px-5 py-14 sm:px-8 lg:px-12 lg:py-20">
          <div className="w-full max-w-md">
            <p className="text-xs font-bold uppercase text-[#31725b]">Workspace access</p>
            <h1 className="mt-4 font-serif text-5xl leading-none text-[#101712]">Welcome back.</h1>
            <p className="mt-4 leading-7 text-[#68736b]">Sign in to manage products, review try-on quality, and monitor storefront activity.</p>

            <GoogleSignIn nextPath={nextPath} login />
            <form className="mt-10 space-y-6" onSubmit={handleSubmit} aria-busy={isSubmitting} aria-describedby="login-feedback">
              <label className="block">
                <span className="mb-2 block text-sm font-bold">Email</span>
                <span className="relative block">
                  <Mail className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#849087]" />
                  <input type="email" required autoComplete="email" aria-invalid={invalid === 'email' || invalid === 'credentials'} aria-describedby="login-feedback" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" className="h-12 w-full border border-black/15 bg-white pl-12 pr-4 text-[#172019] outline-hidden placeholder:text-[#9ca49e] focus:border-[#31725b]" />
                </span>
              </label>

              <label className="block">
                <span id="login-password-label" className="mb-2 block text-sm font-bold">Password</span>
                <span className="relative block">
                  <Lock className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#849087]" />
                  <input aria-labelledby="login-password-label" type={showPassword ? 'text' : 'password'} required autoComplete="current-password" aria-invalid={invalid === 'password' || invalid === 'credentials'} aria-describedby="login-feedback" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" className="h-12 w-full border border-black/15 bg-white pl-12 pr-16 text-[#172019] outline-hidden placeholder:text-[#9ca49e] focus:border-[#31725b]" />
                  <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword((current) => !current)} className="absolute right-2 top-1/2 inline-flex h-10 min-w-10 -translate-y-1/2 items-center justify-center px-2 text-xs font-bold text-[#667169] hover:text-[#183f32]">{showPassword ? 'Hide' : 'Show'}</button>
                </span>
              </label>

              <label className="block text-sm font-bold">
                Authenticator or recovery code (if enabled)
                <input autoComplete="one-time-code" spellCheck={false} maxLength={48} value={mfaCode}
                  onChange={event => setMfaCode(event.target.value)} className="mt-2 h-12 w-full border border-black/15 bg-white px-4" />
              </label>
              <div className="flex items-center justify-end text-sm">
                <Link href="/auth/forgot-password" className="font-bold text-[#183f32] hover:text-[#31725b]">Forgot password?</Link>
              </div>

              <button type="submit" disabled={isSubmitting} className="inline-flex h-12 w-full items-center justify-center gap-2 bg-[#183f32] px-5 text-sm font-bold text-white hover:bg-[#245a48] disabled:cursor-not-allowed disabled:opacity-50">
                {isSubmitting ? 'Signing in...' : 'Sign in'} <ArrowRight className="h-4 w-4" />
              </button>
            </form>

            <FeedbackMessage id="login-feedback" feedback={status ? { message: status, tone: 'error' } : null} />


          </div>
        </section>

        <aside className="flex items-center bg-[#eaf0e9] px-5 py-14 sm:px-8 lg:px-16 lg:py-20">
          <div className="max-w-xl">
            <p className="text-xs font-bold uppercase text-[#31725b]">Inside your workspace</p>
            <h2 className="mt-5 font-serif text-4xl leading-tight text-[#101712] sm:text-5xl">Product readiness at a glance.</h2>
            <p className="mt-5 max-w-lg leading-7 text-[#5d6961]">Review every garment from upload through preparation, approval, storefront mapping, and live performance.</p>
            <div className="mt-10 border-y border-black/10">
              {['Garment cache and mapping status', 'Quality and latency review', 'Storefront usage and launch checks'].map((item) => (
                <p key={item} className="flex items-center gap-3 border-b border-black/10 py-5 text-sm font-semibold last:border-b-0"><Check className="h-4 w-4 text-[#31725b]" />{item}</p>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
}
