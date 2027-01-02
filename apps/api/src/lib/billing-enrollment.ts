import { waitlistActive } from './edge-control';

export type BillingMode = 'test' | 'live';

// Provider readiness is independent of permission to enroll new merchants.
export function productionBillingErrors(env: NodeJS.ProcessEnv): string[] {
  const errors: string[] = [];
  const live = env.DRAPIXAI_API_ENVIRONMENT === 'live';
  const stripe = env.DRAPIXAI_STRIPE_BILLING_ENABLED ?? '0';
  const razorpay = env.DRAPIXAI_RAZORPAY_BILLING_ENABLED ?? '0';
  if (!['0', '1'].includes(stripe)) errors.push('DRAPIXAI_STRIPE_BILLING_ENABLED');
  if (!['0', '1'].includes(razorpay)) errors.push('DRAPIXAI_RAZORPAY_BILLING_ENABLED');
  if (live && stripe !== '1' && razorpay !== '1') {
    errors.push('DRAPIXAI_RAZORPAY_BILLING_ENABLED|DRAPIXAI_STRIPE_BILLING_ENABLED');
  }
  if (stripe === '1') {
    if (env.DRAPIXAI_STRIPE_LIVE_MODE !== (live ? '1' : '0')) errors.push('DRAPIXAI_STRIPE_LIVE_MODE');
    if (env.DRAPIXAI_STRIPE_CURRENCY !== 'usd') errors.push('DRAPIXAI_STRIPE_CURRENCY');
  }
  return errors;
}

// Deployment owners may set the live switch only for the approved release.
// Existing agreements still need cancellation, invoice reads and reconciliation.
export function enrollmentAllowed(mode: BillingMode, env = process.env): boolean {
  if (waitlistActive(env)) return false;
  if (mode === 'test') return env.DRAPIXAI_API_ENVIRONMENT === 'sandbox';
  return mode === 'live' && env.DRAPIXAI_API_ENVIRONMENT === 'live'
    && env.DRAPIXAI_PUBLIC_ENROLLMENT_ENABLED === '1'
    && env.DRAPIXAI_REQUIRE_NEON_STAGING !== '1' && env.DRAPIXAI_NEON_INTEGRATION !== '1';
}
