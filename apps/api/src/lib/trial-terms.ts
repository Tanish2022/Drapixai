import catalog, { type BillingCurrency } from './product-catalog';
import offers from './launch-offers.json';
import type { BillingMode } from './billing-enrollment';

// Persist the version on new agreements. An unversioned audit entry always
// belongs to the historical contract, even for USD where both fees are equal.
export const PUBLIC_TRIAL_PLAN = 'trial_public_v1';
export const TRIAL_PLANS = ['trial', PUBLIC_TRIAL_PLAN];
const LEGACY_V1 = { days: 10, quota: 120, amountMinor: { INR: 100, USD: 100 } } as const;
export const PUBLIC_V1 = {
  days: 10, quota: 50, reminderHours: 48, amountMinor: { INR: 1000, USD: 100 },
} as const;

// Shared integer pricing for browser display checks and provider plan selection.
// Only the server can determine which cohort the merchant belongs to.
export function founderPriceMinor(base: number, quality: 'standard'|'hd', percent: number) {
  const { founders } = offers;
  if (!Number.isSafeInteger(base) || base <= 0 || ![founders.original, founders[quality]].includes(percent)) return null;
  const price = base - Math.round(base * percent / 100);
  return price > 0 ? price : null;
}

export function validStandardQuote(base: number, amount: unknown, cycles: unknown, percent?: number) {
  if (typeof cycles !== 'number' || !Number.isSafeInteger(cycles) || cycles < 1 || cycles > 119) return false;
  if (percent === undefined) return amount === base;
  const expected = founderPriceMinor(base, 'standard', percent);
  return expected !== null && cycles === offers.founders.months && amount === expected;
}

export type TrialVersion = 'legacy-v1' | 'public-v1';
export function trialTerms(currency: BillingCurrency, version: TrialVersion) {
  const terms = version === 'public-v1' ? PUBLIC_V1 : LEGACY_V1;
  return {
    trialVersion: version, trialAmountMinor: terms.amountMinor[currency],
    trialDays: terms.days, trialQuota: terms.quota, trialQuality: 'standard' as const,
    reminderHours: PUBLIC_V1.reminderHours, pauseAtQuota: true,
  };
}

export type TrialTerms = ReturnType<typeof trialTerms>;

export function resolveTrial(currency: BillingCurrency, mode: BillingMode): TrialTerms {
  const { publicTrial } = offers;
  const version = process.env.DRAPIXAI_TRIAL_VERSION ?? 'legacy-v1';
  if (version === 'legacy-v1' && mode === 'test' && catalog.trial.days === LEGACY_V1.days
    && catalog.trial.quota === LEGACY_V1.quota && catalog.trial.amountMinor[currency] === LEGACY_V1.amountMinor[currency]) {
    return trialTerms(currency, version);
  }
  // New proposals must get a new version instead of changing a recorded offer.
  if (version !== 'public-v1' || publicTrial.days !== PUBLIC_V1.days || publicTrial.quota !== PUBLIC_V1.quota
    || publicTrial.reminderHours !== PUBLIC_V1.reminderHours
    || publicTrial.amountMinor[currency] !== PUBLIC_V1.amountMinor[currency]) throw Error('TRIAL_VERSION_INVALID');
  return trialTerms(currency, version);
}

export function matchesTrialTerms(input: Record<string, unknown>, terms: TrialTerms) {
  return Object.entries(terms).every(([key, value]) => input[key] === value);
}

export function acceptsTrial(input: Record<string, unknown> | undefined, terms: TrialTerms) {
  if (input?.consent !== true) return false;
  if (terms.trialVersion === 'legacy-v1' && input.trialVersion === undefined) {
    return Object.entries(terms).every(([key, value]) =>
      input[key] === value || (input[key] === undefined && key !== 'trialDays' && key !== 'trialAmountMinor'));
  }
  return matchesTrialTerms(input, terms);
}
