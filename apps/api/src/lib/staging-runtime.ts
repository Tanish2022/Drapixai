import { PrismaClient } from '@prisma/client';
import { isStagingEndpoint, normalizeNeonStagingUrl, stagingService, type StagingService } from './neon-staging';

// Some operator tools import the application database directly, without
// bootstrap.ts. Never give them an unchecked pool on either staging site.
const profileFields = [
  'DRAPIXAI_NEON_INTEGRATION', 'DRAPIXAI_PUBLIC_REGISTRATION_ENABLED', 'DRAPIXAI_PUBLIC_ENROLLMENT_ENABLED',
  'DRAPIXAI_S3_SERVER_SIDE_ENCRYPTION', 'DRAPIXAI_S3_KMS_KEY_ID', 'DRAPIXAI_SHOPIFY_ENABLED', 'DRAPIXAI_SHOPIFY_DEV_STORE',
  'DRAPIXAI_TRIAL_VERSION', 'DRAPIXAI_RAZORPAY_KEY_ID', 'DRAPIXAI_STRIPE_SECRET_KEY',
  'DRAPIXAI_REQUIRE_NEON_STAGING', 'DRAPIXAI_API_ENVIRONMENT', 'DRAPIXAI_RAZORPAY_BILLING_ENABLED',
  'DRAPIXAI_STRIPE_BILLING_ENABLED', 'DRAPIXAI_TRYON_INTAKE_ENABLED', 'DRAPIXAI_STRIPE_LIVE_MODE',
  'DATABASE_URL', 'DRAPIXAI_AUDIT_LOG_SECRET', 'DRAPIXAI_AUDIT_LOG_PREVIOUS_SECRETS',
  'DRAPIXAI_MERCHANT_MFA_KEY', 'DRAPIXAI_MERCHANT_MFA_PREVIOUS_KEY', 'DRAPIXAI_ISOLATED_AUDIT_CHECKPOINT',
];
let verified: { client: PrismaClient, profile: (string | undefined)[] } | undefined;

export function verifiedStagingClient(): PrismaClient | undefined {
  const url = process.env.DATABASE_URL;
  const pinned = process.env.DRAPIXAI_REQUIRE_NEON_STAGING === '1' || process.env.DRAPIXAI_NEON_INTEGRATION === '1';
  if (!pinned && !verified && !isStagingEndpoint(url)) return;
  const ready = verified;
  if (!ready || profileFields.some((name, i) => process.env[name] !== ready.profile[i])) {
    throw new Error('STAGING_PREFLIGHT_REQUIRED');
  }
  return ready.client;
}

export async function prepareStagingClient(service: StagingService) {
  if (!service || stagingService(process.env) !== service || verified) {
    throw new Error('INVALID_STAGING_BOOTSTRAP');
  }
  const datasourceUrl = normalizeNeonStagingUrl(process.env.DATABASE_URL, service);
  const profile = profileFields.map(name => process.env[name]);
  const { requireStagingContinuity } = await import('./staging-continuity');
  const client = new PrismaClient({ datasourceUrl, log: [] });
  try {
    await requireStagingContinuity(client, service);
    verified = { client, profile };
  } catch (error) {
    await client.$disconnect().catch(() => undefined);
    throw error;
  }
}
