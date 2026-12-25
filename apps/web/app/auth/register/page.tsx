'use client';

import { catalog, monthlyPlans, pricePair } from '@/app/lib/product-info';
import { isPublicPlan } from '../../../../api/src/lib/product-catalog';
import Link from 'next/link';
import { newPasswordConstraints, newPasswordHint } from '@/app/lib/new-password';
import { ArrowRight, Check, Lock, Mail, ShieldCheck, User } from 'lucide-react';
import { Suspense, useState } from 'react';
import GoogleSignIn from '@/app/components/GoogleSignIn';
import { useSearchParams } from 'next/navigation';
import { trialAvailability, trialDetailsUrl } from '@/app/lib/trial-offer';
import BrandLogo from '@/app/components/BrandLogo';
import FeedbackMessage from '@/app/components/FeedbackMessage';
import { requestJson, userError, errorField, type FeedbackTone } from '@/app/lib/user-feedback';
import termsMetadata from '../../../../api/src/legal/terms-metadata.json';

const readPlanKey = (value: string | null) => {
  const normalized = String(value || '').trim().toLowerCase();
  return isPublicPlan(normalized) ? normalized : null;
};

const getSafeNextPath = (value: string | null) =>
  value?.startsWith('/') && !value.startsWith('//') && !/[\\\u0000-\u001f\u007f]/.test(value) ? value : '/onboarding';

const fieldClass = 'h-12 w-full border border-black/15 bg-white pl-12 pr-4 text-[#172019] outline-hidden placeholder:text-[#9ca49e] focus:border-[#31725b] disabled:bg-[#eef1ed] disabled:text-[#78837b]';

function RegisterPageContent() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [status, setStatus] = useState('');
  const [statusTone, setStatusTone] = useState<FeedbackTone>('info');
  const [invalid, setInvalid] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [otpRequested, setOtpRequested] = useState(false);
  const searchParams = useSearchParams();
  const initialPlan = readPlanKey(searchParams.get('plan'));
  const [choice, setChoice] = useState<string>();
  const selectedPlan = choice === undefined ? initialPlan : readPlanKey(choice);
  const preference = selectedPlan ? catalog[selectedPlan] : null;
  const nextPath = getSafeNextPath(searchParams.get('next'));

  const requestOtp = async () => {
    await requestJson('/api/merchant/auth/register/request-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    }, { context: 'register', fallback: 'We could not send a verification code. Check your email address and try again.' });
    setStatusTone('info');
    setStatus('If this email is eligible for signup, you’ll receive a code shortly. Already have an account? Sign in or reset your password.');
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;
    if (!name.trim()) {
      setStatusTone('error');
      setStatus('Enter your brand or company name.');
      return;
    }
    if (!agreeTerms) {
      setStatusTone('error');
      setStatus('Please accept the terms to continue.');
      return;
    }

    setStatus('');
    setInvalid(undefined);
    setIsSubmitting(true);
    try {
      if (!otpRequested) {
        await requestOtp();
        setOtpRequested(true);
        return;
      }

      const data = await requestJson('/api/dashboard/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'register', email, password, otp, companyName: name.trim(), selectedPlan, termsAcceptance: { accepted: agreeTerms, ...termsMetadata } }),
      }, { context: 'register', fallback: 'Check your account details and verification code, then try again.' });
      if (data.ok !== true) throw new Error('INVALID_SESSION_RESPONSE');

      // Load the protected page with the new cookie, even if it was previously prefetched.
      window.location.replace(nextPath);
    } catch (error) {
      setInvalid(errorField(error));
      setStatusTone('error');
      setStatus(userError(error, 'Account creation did not finish. Try signing in to check whether the account was created.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const resendOtp = async () => {
    if (isSubmitting || !otpRequested) return;
    setOtp('');
    setInvalid(undefined);
    setIsSubmitting(true);
    try {
      await requestOtp();
    } catch (error) {
      setStatusTone('error');
      setStatus(userError(error, 'We could not resend the code. Please wait and try again.'));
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
          <p className="text-sm text-[#68736b]"><span className="hidden sm:inline">Already registered? </span><Link href={`/auth/login?next=${encodeURIComponent(nextPath)}`} className="font-bold text-[#183f32] hover:text-[#31725b]">Sign in</Link></p>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1440px] lg:grid-cols-[1.08fr_0.92fr]">
        <section className="px-5 py-14 sm:px-8 lg:px-12 lg:py-20">
          <div className="w-full max-w-xl">
            <p className="text-xs font-bold uppercase text-[#31725b]">Brand workspace</p>
            <h1 className="mt-4 font-serif text-4xl leading-tight text-[#101712] sm:text-5xl">{otpRequested ? 'Check your email.' : 'Create your workspace.'}</h1>
            <p className="mt-4 max-w-lg leading-7 text-[#68736b]">{otpRequested ? 'Use the newest six-digit code. Never share it with anyone.' : 'Verify your work email to get started. No payment or trial starts at signup.'}</p>

            {initialPlan ? (
              <div className="mt-6 border-l-4 border-[#31725b] bg-[#eaf0e9] px-5 py-4 text-sm leading-6">
                <label className="flex flex-wrap items-center gap-x-4 gap-y-2 font-semibold">
                  Plan preference
                  <select value={selectedPlan ?? ''} disabled={otpRequested || isSubmitting}
                    onChange={event => setChoice(event.target.value)} className="min-h-11 border border-black/20 bg-white px-3">
                    <option value="">Decide later</option>
                    {monthlyPlans.map(plan => <option key={plan.key} value={plan.key}>{plan.name}</option>)}
                  </select>
                </label>
                <p aria-live="polite" className="mt-2">{preference
                  ? <>{pricePair(preference.monthlyAmountMinor)} per month for {preference.quota.toLocaleString('en-US')} successful try-ons. Email signup saves your preference only.</>
                  : 'You can choose a plan after signup.'}</p>
              </div>
            ) : null}

            <form id="merchant-signup" className="mt-7 grid gap-5 sm:grid-cols-2" onSubmit={handleSubmit} aria-busy={isSubmitting} aria-describedby="register-feedback">
              <p className="text-xs font-bold uppercase tracking-widest text-[#31725b] sm:col-span-2">Step {otpRequested ? '2 of 2 · Verify email' : '1 of 2 · Create account'}</p>
              {!otpRequested ? <>
              <label className="block sm:col-span-2">
                <span className="mb-2 block text-sm font-bold">Brand or company name</span>
                <span className="relative block"><User className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#849087]" /><input type="text" name="organization" autoComplete="organization" required maxLength={120} disabled={isSubmitting} value={name} onChange={(event) => setName(event.target.value)} placeholder="Your brand" className={fieldClass} /></span>
              </label>

              <label className="block sm:col-span-2">
                <span className="mb-2 block text-sm font-bold">Work email</span>
                <span className="relative block"><Mail className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#849087]" /><input type="email" required autoComplete="email" aria-invalid={invalid === 'email' || invalid === 'credentials'} aria-describedby="register-feedback" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" disabled={otpRequested || isSubmitting} className={fieldClass} /></span>
              </label>

              <label className="block sm:col-span-2">
                <span id="register-password-label" className="mb-2 block text-sm font-bold">Password</span>
                <span className="relative block">
                  <Lock className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#849087]" />
                  <input aria-labelledby="register-password-label" type={showPassword ? 'text' : 'password'} required autoComplete="new-password" {...newPasswordConstraints} aria-invalid={invalid === 'password' || invalid === 'credentials'} aria-describedby="register-password-hint register-feedback" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Create a strong password" disabled={otpRequested || isSubmitting} className={`${fieldClass} pr-16`} />
                  <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword((current) => !current)} className="absolute right-2 top-1/2 inline-flex h-10 min-w-10 -translate-y-1/2 items-center justify-center px-2 text-xs font-bold text-[#667169] hover:text-[#183f32]">{showPassword ? 'Hide' : 'Show'}</button>
                </span>
                <span id="register-password-hint" className="mt-2 block text-xs text-[#68736b]">{newPasswordHint}</span>
              </label>
              </> : null}

              {otpRequested ? (
                <div className="border border-[#a8bbae] bg-[#edf3ee] p-5 sm:col-span-2">
                  <p className="mb-4 break-words text-sm text-[#415047]">Check <strong>{email}</strong> for a verification code.</p>
                  <label className="block">
                    <span className="mb-2 block text-sm font-bold text-[#183f32]">Email verification code</span>
                    <span className="relative block"><ShieldCheck className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#31725b]" /><input autoFocus type="text" required pattern="[0-9]{6}" inputMode="numeric" autoComplete="one-time-code" maxLength={6} aria-invalid={invalid === 'otp'} aria-describedby="register-feedback" value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, ''))} placeholder="Enter the 6-digit code" className={fieldClass} /></span>
                  </label>
                  <button type="button" onClick={resendOtp} disabled={isSubmitting} className="mt-3 text-sm font-bold text-[#183f32] hover:text-[#31725b] disabled:opacity-50">Resend verification code</button>
                  <button type="button" disabled={isSubmitting} onClick={() => { setOtpRequested(false); setOtp(''); setInvalid(undefined); setStatus(''); setShowPassword(false); }} className="mt-3 block text-sm font-bold text-[#183f32] underline underline-offset-4 disabled:opacity-50">Change email or account details</button>
                </div>
              ) : null}


              {!otpRequested ? <p className="text-sm leading-6 text-[#5d6961] sm:col-span-2">We use your email, password and brand name to create and secure your workspace and send account messages. Read the <Link href="/privacy" className="font-semibold text-[#183f32] underline">Privacy Policy</Link>. Analytics stays off unless you opt in through Cookie preferences.</p> : null}

              {!otpRequested ? <label className="flex items-start gap-3 text-sm leading-6 text-[#68736b] sm:col-span-2">
                <input type="checkbox" disabled={isSubmitting} required checked={agreeTerms} onChange={(event) => setAgreeTerms(event.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-[#183f32]" />
                <span>I accept the <Link href={`/terms/${termsMetadata.version}`} target="_blank" rel="noopener noreferrer" className="font-bold text-[#183f32] underline">Terms of Service (version {termsMetadata.version}, opens a new tab)</Link>.</span>
              </label> : null}
              <button type="submit" disabled={!agreeTerms || isSubmitting} className="inline-flex h-12 items-center justify-center gap-2 bg-[#183f32] px-5 text-sm font-bold text-white hover:bg-[#245a48] disabled:cursor-not-allowed disabled:opacity-50 sm:col-span-2">
                {isSubmitting ? (otpRequested ? 'Verifying...' : 'Sending code...') : (otpRequested ? 'Verify and create workspace' : 'Send verification code')}
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
            {!otpRequested && <GoogleSignIn nextPath={nextPath} disabled={!agreeTerms || isSubmitting} />}

            <FeedbackMessage id="register-feedback" feedback={status ? { message: status, tone: statusTone } : null} />


          </div>
        </section>

        <aside className="bg-[#eaf0e9] px-5 py-14 sm:px-8 lg:px-14 lg:py-20">
          <div className="sticky top-10">
            <p className="text-xs font-bold uppercase text-[#31725b]">After signup</p>
            <h2 className="mt-5 font-serif text-4xl leading-tight text-[#101712]">Start with one product.</h2>
            <p className="mt-5 leading-7 text-[#5d6961]">Your store stays unchanged while you prepare a private preview.</p>
            <ol className="mt-10 border-t border-black/10">
              {['Gather a product name, SKU and a clear photo of one top', 'Preview the top when try-on access is active', 'Verify your store and review the result before installation'].map((item, index) => (
                <li key={item} className="grid grid-cols-[3rem_1fr] border-b border-black/10 py-5 text-sm font-semibold"><span className="text-[#58665d]">0{index + 1}</span>{item}</li>
              ))}
            </ol>
            <div className="mt-10 border-l-4 border-[#183f32] bg-white px-5 py-5">
              <p className="flex items-center gap-2 text-sm font-bold"><Check className="h-4 w-4 text-[#31725b]" /> Workspace access</p>
              <p className="mt-2 text-sm text-[#68736b]">A workspace saves your setup. Pilot access is by invitation. {trialAvailability} <Link href={trialDetailsUrl} className="underline">View trial details</Link></p>
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-[#fbfcf9] text-[#68736b]">Loading registration...</div>}>
      <RegisterPageContent />
    </Suspense>
  );
}
