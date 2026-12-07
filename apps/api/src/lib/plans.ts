import publicPlanCatalog from './public-plan-catalog.json';

export const TRIAL_TRYONS = publicPlanCatalog.trial.quota;
export const TRIAL_DAYS = 10;
const ENTERPRISE_DEFAULT_QUOTA = Number(process.env.DRAPIXAI_ENTERPRISE_QUOTA || 100000);

export const PUBLIC_PLAN_KEYS = ['starter', 'growth'] as const;
export type PublicPlanKey = (typeof PUBLIC_PLAN_KEYS)[number];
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
  quality: 'standard';
  active: boolean;
  inactive: boolean;
  blockedReason: 'PLAN_INACTIVE' | 'TRIAL_EXPIRED' | 'SUBSCRIPTION_INACTIVE' | 'SUBSCRIPTION_PERIOD_EXPIRED' | null;
  trialDaysLeft: number;
};

const PLAN_CONFIG: Record<PlanKey, PlanConfig> = {
  // Dedicated REST entitlement. Generic subscription/SDK callers stay closed.
  api_metered: { key: 'api_metered', name: 'Pay-as-you-go API', quota: 0, quality: 'standard', active: false },
  trial: {
    key: 'trial',
    name: 'Trial',
    quota: TRIAL_TRYONS,
    quality: 'standard',
    active: true,
  },
  starter: {
    key: 'starter',
    name: 'Starter',
    quota: publicPlanCatalog.starter.quota,
    quality: 'standard',
    active: true,
  },
  growth: {
    key: 'growth',
    name: 'Growth',
    quota: publicPlanCatalog.growth.quota,
    quality: 'standard',
    active: true,
  },
  pro: {
    key: 'pro',
    name: 'Pro (retired)',
    quota: 25000,
    quality: 'standard',
    active: true,
  },
  enterprise: {
    key: 'enterprise',
    name: 'Enterprise',
    quota: ENTERPRISE_DEFAULT_QUOTA,
    quality: 'standard',
    active: true,
  },
  expired: {
    key: 'expired',
    name: 'Expired',
    quota: 0,
    quality: 'standard',
    active: false,
  },
  canceled: {
    key: 'canceled',
    name: 'Canceled',
    quota: 0,
    quality: 'standard',
    active: false,
  },
  none: {
    key: 'none',
    name: 'No Plan',
    quota: 0,
    quality: 'standard',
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
  PLAN_CONFIG[normalizePlanKey(value)];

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

export const getPlanAccessContext = (input: PlanAccessInput): PlanAccessContext => {
  const normalizedPlan = normalizePlanKey(input.planType);
  const config = PLAN_CONFIG[normalizedPlan];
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

  return {
    normalizedPlan,
    planName: config.name,
    quota: config.quota,
    quality: config.quality,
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
