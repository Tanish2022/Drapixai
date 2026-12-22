import publicPlanCatalog, { PUBLIC_PLAN_KEYS, type PublicPlanKey, standardQuality } from './product-catalog';
import { PUBLIC_TRIAL_PLAN, PUBLIC_V1 } from './trial-terms';
import type { Quality } from './subscription-credits';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
export { PUBLIC_PLAN_KEYS, type PublicPlanKey };

export const TRIAL_TRYONS = publicPlanCatalog.trial.quota;
export const TRIAL_DAYS = publicPlanCatalog.trial.days;
const ENTERPRISE_DEFAULT_QUOTA = Number(process.env.DRAPIXAI_ENTERPRISE_QUOTA || 100000);

export const getMonthlyPriceMinor = (plan: PublicPlanKey, currency: 'USD' | 'INR') =>
  publicPlanCatalog[plan].monthlyAmountMinor[currency];
// Existing subscriptions and invoices can still refer to the retired tier.
export type BillingPlanKey = PublicPlanKey | 'pro';
export type PlanKey =
  | 'trial'
  | 'api_metered'
  | BillingPlanKey
  | 'enterprise'
  | 'expired'
  | 'canceled'
  | 'none';

type PlanConfig = {
  key: PlanKey;
  name: string;
  quota: number;
  quality: 'standard';
  active: boolean;
};

export type PlanAccessInput = {
  subscriptionQuality?: string | null;
  planType?: string | null;
  subscriptionStatus?: string | null;
  subscriptionProvider?: string | null;
  subscriptionCurrentPeriodEndsAt?: Date | string | null;
  trialExpiresAt?: Date | string | null;
  at?: Date | string | null;
};

export type PlanAccessContext = {
  normalizedPlan: PlanKey;
  planName: string;
  quota: number;
  quality: Quality;
  active: boolean;
  inactive: boolean;
  blockedReason: 'PLAN_INACTIVE' | 'TRIAL_EXPIRED' | 'SUBSCRIPTION_INACTIVE' | 'SUBSCRIPTION_PERIOD_EXPIRED' | 'QUALITY_UNAVAILABLE' | null;
  trialDaysLeft: number;
};

const PLAN_CONFIG: Record<PlanKey, PlanConfig> = {
  // Dedicated REST entitlement. Generic subscription/SDK callers stay closed.
  api_metered: { key: 'api_metered', name: publicPlanCatalog.apiMetered.name, quota: 0, quality: standardQuality, active: false },
  trial: {
    key: 'trial',
    name: publicPlanCatalog.trial.name,
    quota: TRIAL_TRYONS,
    quality: standardQuality,
    active: true,
  },
  starter: {
    key: 'starter',
    name: publicPlanCatalog.starter.name,
    quota: publicPlanCatalog.starter.quota,
    quality: standardQuality,
    active: true,
  },
  growth: {
    key: 'growth',
    name: publicPlanCatalog.growth.name,
    quota: publicPlanCatalog.growth.quota,
    quality: standardQuality,
    active: true,
  },
  pro: {
    key: 'pro',
    name: 'Pro (retired)',
    quota: 25000,
    quality: standardQuality,
    active: true,
  },
  enterprise: {
    key: 'enterprise',
    name: publicPlanCatalog.enterprise.name,
    quota: ENTERPRISE_DEFAULT_QUOTA,
    quality: standardQuality,
    active: true,
  },
  expired: {
    key: 'expired',
    name: 'Expired',
    quota: 0,
    quality: standardQuality,
    active: false,
  },
  canceled: {
    key: 'canceled',
    name: 'Canceled',
    quota: 0,
    quality: standardQuality,
    active: false,
  },
  none: {
    key: 'none',
    name: 'No Plan',
    quota: 0,
    quality: standardQuality,
    active: false,
  },
};

const INACTIVE_SUBSCRIPTION_STATUSES = new Set([
  'canceled',
  'cancelled',
  'expired',
  'inactive',
  'past_due',
  'paused',
  'incomplete',
  'incomplete_expired',
  'unpaid',
  'suspended',
]);

const normalizeSubscriptionStatus = (value: string | null | undefined) =>
  String(value || '').trim().toLowerCase();

const normalizeTrialExpiry = (value: Date | string | null | undefined) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};

const STRIPE_PERIOD_GRACE_MS = 15 * 60 * 1000;

export const normalizePlanKey = (value: string | null | undefined): PlanKey => {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === PUBLIC_TRIAL_PLAN) return 'trial';
  if (Object.prototype.hasOwnProperty.call(PLAN_CONFIG, normalized)) {
    return normalized as PlanKey;
  }
  return 'none';
};

export const normalizeSelectedPlan = (value: string | null | undefined): PublicPlanKey | null => {
  const normalized = String(value || '').trim().toLowerCase();
  return (PUBLIC_PLAN_KEYS as readonly string[]).includes(normalized)
    ? (normalized as PublicPlanKey)
    : null;
};

export const normalizeRecordedBillingPlan = (value: string | null | undefined): BillingPlanKey | null =>
  String(value || '').trim().toLowerCase() === 'pro' ? 'pro' : normalizeSelectedPlan(value);

export const getPlanConfig = (value: string | null | undefined): PlanConfig =>
  value?.trim().toLowerCase() === PUBLIC_TRIAL_PLAN
    ? { ...PLAN_CONFIG.trial, quota: PUBLIC_V1.quota } : PLAN_CONFIG[normalizePlanKey(value)];

export const getPlanQuota = (value: string | null | undefined) =>
  getPlanConfig(value).quota;

export const getPlanName = (value: string | null | undefined) =>
  getPlanConfig(value).name;

export const getPlanQuality = (value: string | null | undefined) =>
  getPlanConfig(value).quality;

export const hasActivePlanAccess = (value: string | null | undefined) =>
  getPlanConfig(value).active;

export const isInactivePlan = (value: string | null | undefined) => {
  const plan = normalizePlanKey(value);
  return plan === 'expired' || plan === 'canceled' || plan === 'none';
};

// No request or environment switch alone can select an unapproved package.
// Images without the reviewed, read-only scope file remain Standard only.
export function releasedQuality(value: unknown, family = 'upper'): value is Quality {
  if (value === 'standard') return true;
  if (value !== 'hd') return false;
  const category = family === 'upper' ? 'tops' : family === 'lower' ? 'bottoms' : family === 'full' ? 'one-piece' : null;
  if (!category) return false;
  try {
    const scope = JSON.parse(readFileSync(resolve(__dirname, '../../../../deploy/release/launch-scope.json'), 'utf8'));
    const digest = scope.fineTunedPackageSha256?.[category + '-hd'];
    return scope.stage === 'public' && typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest)
      && digest === process.env.DRAPIXAI_APPROVED_HD_PACKAGE_SHA256;
  } catch { return false; }
}

export function inferenceQuality(requested: unknown, entitlement: Quality, family: string) {
  const value = requested === undefined ? entitlement : requested;
  return value === entitlement && releasedQuality(value, family) ? entitlement : null;
}

export const getPlanAccessContext = (input: PlanAccessInput): PlanAccessContext => {
  const normalizedPlan = normalizePlanKey(input.planType);
  const config = getPlanConfig(input.planType);
  const subscriptionStatus = normalizeSubscriptionStatus(input.subscriptionStatus);
  const trialExpiresAt = normalizeTrialExpiry(input.trialExpiresAt);
  const subscriptionPeriodEndsAt = normalizeTrialExpiry(input.subscriptionCurrentPeriodEndsAt);
  const at = normalizeTrialExpiry(input.at) || new Date();
  const trialDaysLeft = normalizedPlan === 'trial' && trialExpiresAt
    ? Math.max(0, Math.ceil((trialExpiresAt.getTime() - at.getTime()) / (1000 * 60 * 60 * 24)))
    : 0;

  let active = config.active;
  let blockedReason: PlanAccessContext['blockedReason'] = active ? null : 'PLAN_INACTIVE';

  if (active && normalizedPlan === 'trial' && (!trialExpiresAt || trialExpiresAt.getTime() <= at.getTime())) {
    active = false;
    blockedReason = 'TRIAL_EXPIRED';
  }

  if (active && INACTIVE_SUBSCRIPTION_STATUSES.has(subscriptionStatus)) {
    active = false;
    blockedReason = 'SUBSCRIPTION_INACTIVE';
  }

  if (active && input.subscriptionProvider === 'stripe'
    && (!['active', 'trialing'].includes(subscriptionStatus) || !subscriptionPeriodEndsAt)) {
    active = false;
    blockedReason = 'SUBSCRIPTION_INACTIVE';
  }

  if (active && input.subscriptionProvider === 'razorpay') {
    const allowed = normalizedPlan === 'trial' ? ['trialing', 'non_renewing'] : ['active', 'non_renewing'];
    if (!subscriptionPeriodEndsAt || !allowed.includes(subscriptionStatus)) {
      active = false;
      blockedReason = 'SUBSCRIPTION_INACTIVE';
    } else if (subscriptionPeriodEndsAt <= at) {
      active = false;
      blockedReason = 'SUBSCRIPTION_PERIOD_EXPIRED';
    }
  }

  if (
    active
    && input.subscriptionProvider === 'stripe'
    && subscriptionPeriodEndsAt
    && subscriptionPeriodEndsAt.getTime() + STRIPE_PERIOD_GRACE_MS <= at.getTime()
  ) {
    active = false;
    blockedReason = 'SUBSCRIPTION_PERIOD_EXPIRED';
  }

  const quality = input.subscriptionQuality ?? config.quality;
  if (active && (!releasedQuality(quality) || (normalizedPlan === 'trial' && quality !== 'standard'))) {
    active = false;
    blockedReason = 'QUALITY_UNAVAILABLE';
  }
  return {
    normalizedPlan,
    planName: config.name,
    quota: config.quota,
    quality: quality === 'hd' ? 'hd' : 'standard',
    active,
    inactive: !active,
    blockedReason,
    trialDaysLeft,
  };
};

export const formatPlanLabel = (value: string | null | undefined) => {
  const normalized = normalizePlanKey(value);
  return PLAN_CONFIG[normalized].name;
};
