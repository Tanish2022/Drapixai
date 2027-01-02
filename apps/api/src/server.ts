import { processFeedImports } from './services/catalog-feed-worker';
import { releaseMissedDeliveries } from './lib/quota-reservations';
import { reconcileTryOns } from './services/tryon-reconciliation';
import { isTryOnIntakeEnabled } from './lib/tryon-intake';
import { issueMonthlyApiBills } from './lib/metered-api';
import { DRAP_STANDARD, DRAP_PROFILE, productionProfileConfigured } from './lib/production-ai';
import { stockFashnHeaders, servingWorkerReady, STOCK_UPPER_CACHE, STOCK_UPPER_PROFILE } from './lib/stock-fashn-receipt';
import 'dotenv/config';
import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import { isStorefrontBrowserPath } from './lib/cors-origin-cache';
import helmet from 'helmet';
import { prisma } from './lib/prisma';
import { createRequestRedis } from './lib/request-redis';
import authRoutes from './routes/auth';
import accountTermsRoutes from './routes/account-terms';
import sdkRoutes from './routes/sdk';
import analyticsRoutes from './routes/analytics';
import adminRoutes from './routes/admin';
import publicRoutes from './routes/public';
import accountRoutes from './routes/account';
import shopifyRoutes, { disabledShopifyStatus } from './routes/shopify';
import shopifyEmbeddedRoutes from './routes/shopify-embedded';
import shopifyStorefrontRoutes from './routes/shopify-storefront';
import shopifyWebhookRoutes from './routes/shopify-webhooks';
import v1Routes from './routes/v1';
import billingRoutes, { stripeWebhookRouter } from './routes/billing';
import { razorpayWebhookRouter } from './routes/razorpay';
import { assertRazorpayEnvironment } from './lib/razorpay';
import cron from 'node-cron';
import { startTrialNotifications } from './services/trial_notifier';
import { getStorageSummary } from './lib/storage';
import { cleanupExpiredUploadFiles, formatLogError } from './lib/security';
import { ensureAdminUser } from './services/admin-bootstrap';
import { processPendingShopifySyncs } from './services/shopify';
import { recoverShopifyPreparationJobs } from './services/shopify-preparation-cleanup';
import { processShopifyCatalogPreparationBatch } from './services/catalog-preparation';
import { withOperationTimeout } from './lib/operation-timeout';
import { runTryOnReviewRetention } from './services/review-retention';
import { createVerifiedStorefrontOriginCache } from './lib/cors-origin-cache';
import { processPendingWebhookDeliveries } from './services/webhooks';
import { observeHttpResponse, renderOperationalMetrics } from './lib/operational-metrics';
import { inputValidationMiddleware } from './lib/input-validation';
import { aiFetch, assertAiMtlsConfiguration } from './lib/ai-client';
import { admissionEpoch, isTryOnAdmissionAcknowledged } from './lib/tryon-concurrency';
import { assertStripeEnvironment } from './lib/billing';
import { productionBillingErrors } from './lib/billing-enrollment';
import { assertSmtpConfiguration } from './services/emailer';
import { getEmailDeliveryConfig, stagingMailDisabled } from './lib/email-delivery-policy';
import { mountEmailWebhook } from './routes/email-webhooks';
import { purgeExpiredEmailEvents } from './services/email-delivery-events';
import { hasStrictDatabaseTransport } from './lib/database-transport';
import { withMaintenanceLease } from './lib/maintenance-lease';
import { getDeliveryRetention, purgeDeliveryMetadata } from './services/delivery-retention';

const app = express();
const emailDeliveryEnabled = Boolean(getEmailDeliveryConfig());
const deliveryRetention = getDeliveryRetention();
const redis = createRequestRedis('API readiness');
const aiBaseUrl = (process.env.DRAPIXAI_AI_URL || '').trim();
const shopifyEnabled = process.env.DRAPIXAI_SHOPIFY_ENABLED === '1';
const shopifyAutoPrepare = process.env.DRAPIXAI_SHOPIFY_AUTO_PREPARE === '1';
const shopifyPreparationBatchSize = Number(process.env.DRAPIXAI_SHOPIFY_PREPARE_BATCH_SIZE || 3);
const reviewRetentionDays = Number(process.env.DRAPIXAI_REVIEW_RETENTION_DAYS || 0);
const reviewRetentionBatchSize = Number(process.env.DRAPIXAI_REVIEW_RETENTION_BATCH_SIZE || 200);

const configuredOrigins = (process.env.DRAPIXAI_CORS_ORIGINS || '*')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const requireProductionConfig = () => {
  if (process.env.NODE_ENV !== 'production') return;

  const missing: string[] = [];
  const weak: string[] = [];
  if (process.env.DEBUG || process.env.NODE_DEBUG || process.env.NODE_DEBUG_NATIVE) {
    weak.push('Disable verbose runtime debugging in production');
  }

  if (Object.keys(process.env).some(name => /^DRAPIXAI_.*(?:_FIXTURE|DISPOSABLE_DB_APPROVAL)$/.test(name) && process.env[name])) {
    weak.push('Remove synthetic test approvals from the production environment');
  }

  const requireValue = (name: string) => {
    const value = (process.env[name] || '').trim();
    if (!value) {
      missing.push(name);
      return '';
    }
    if (/replace-with|RUNPOD_POD_IP|USERNAME:PASSWORD/i.test(value)) {
      weak.push(`${name} contains a placeholder value`);
    }
    return value;
  };
  const requireSecret = (name: string, minLength: number) => {
    const value = requireValue(name);
    if (!value) return;
    if (value.length < minLength) {
      weak.push(`${name} must be at least ${minLength} characters`);
    }
  };
  const requireExact = (name: string, expected: string) => {
    const value = requireValue(name);
    if (value && value !== expected) {
      weak.push(`${name} must equal ${expected}`);
    }
  };
  const requireNumberAtLeast = (name: string, minimum: number) => {
    const value = requireValue(name);
    if (!value) return;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < minimum) {
      weak.push(`${name} must be at least ${minimum}`);
    }
  };
  const requireHttpsUrl = (name: string) => {
    const value = requireValue(name);
    if (!value) return;
    try {
      const parsed = new URL(value);
      const localHost = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname.toLowerCase());
      if (parsed.protocol !== 'https:' || localHost) {
        weak.push(`${name} must use a non-local HTTPS URL`);
      }
    } catch {
      weak.push(`${name} must be a valid URL`);
    }
  };

  for (const name of [
    'DATABASE_URL',
    'REDIS_URL',
    'DRAPIXAI_AI_URL',
    'DRAPIXAI_WEB_BASE_URL',
    'S3_BUCKET',
    'AWS_REGION',
    ...(stagingMailDisabled() ? [] : ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM']),
  ]) {
    requireValue(name);
  }

  requireSecret('JWT_SECRET', 32);
  requireSecret('DRAPIXAI_AUTH_SYNC_TOKEN', 32);
  requireSecret('DRAPIXAI_DASHBOARD_PROXY_TOKEN', 32);
  requireSecret('DRAPIXAI_AI_SERVICE_TOKEN', 32);
  requireSecret('DRAPIXAI_ADMIN_TOKEN', 32);
  if (process.env.DRAPIXAI_ADMIN_BOOTSTRAP_ENABLED === '1') requireSecret('DRAPIXAI_ADMIN_PASSWORD', 12);
  requireSecret('DRAPIXAI_ADMIN_TOTP_SECRET', 16);
  requireSecret('DRAPIXAI_STOREFRONT_TOKEN_SECRET', 32);
  requireSecret('DRAPIXAI_AUDIT_LOG_SECRET', 32);
  requireSecret('DRAPIXAI_METRICS_TOKEN', 32);
  const webhookEncryptionKey = requireValue('DRAPIXAI_WEBHOOK_ENCRYPTION_KEY');
  if (webhookEncryptionKey) {
    try {
      if (Buffer.from(webhookEncryptionKey, 'base64').length !== 32) {
        weak.push('DRAPIXAI_WEBHOOK_ENCRYPTION_KEY must decode to exactly 32 bytes');
      }
    } catch {
      weak.push('DRAPIXAI_WEBHOOK_ENCRYPTION_KEY must be valid base64');
    }
  }
  const apiEnvironment = requireValue('DRAPIXAI_API_ENVIRONMENT');
  if (apiEnvironment && (!['live', 'sandbox'].includes(apiEnvironment) || apiEnvironment !== process.env.DRAPIXAI_API_ENVIRONMENT)) {
    weak.push('DRAPIXAI_API_ENVIRONMENT must equal live or sandbox');
  }
  const secretsProvider = requireValue('DRAPIXAI_SECRETS_PROVIDER');
  if (secretsProvider && !['aws-secrets-manager', 'mounted-file'].includes(secretsProvider)) {
    weak.push('DRAPIXAI_SECRETS_PROVIDER must use aws-secrets-manager or mounted-file in production');
  }
  requireExact('DRAPIXAI_AWS_USE_WORKLOAD_IDENTITY', '1');
  weak.push(...productionBillingErrors(process.env));
  if (secretsProvider === 'aws-secrets-manager' && process.env.DRAPIXAI_AWS_USE_WORKLOAD_IDENTITY !== '1') {
    weak.push('AWS Secrets Manager must be bootstrapped with workload identity');
  }
  if (apiEnvironment === 'live' && ((process.env.AWS_ACCESS_KEY_ID || '').trim() || (process.env.AWS_SECRET_ACCESS_KEY || '').trim())) {
    weak.push('Production live API must not configure AWS_ACCESS_KEY_ID or AWS_SECRET_ACCESS_KEY; use workload identity');
  }
  requireHttpsUrl('DRAPIXAI_AI_URL');
  requireExact('DRAPIXAI_AI_PRIVATE_NETWORK', '1');
  requireExact('DRAPIXAI_AI_MTLS_ENABLED', '1');
  requireValue('DRAPIXAI_AI_MTLS_CERT_FILE');
  requireValue('DRAPIXAI_AI_MTLS_KEY_FILE');
  const allowedAiHosts = requireValue('DRAPIXAI_AI_ALLOWED_HOSTS')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  try {
    const configuredAiHost = new URL(process.env.DRAPIXAI_AI_URL || '').hostname.toLowerCase();
    if (!allowedAiHosts.includes(configuredAiHost)) {
      weak.push('DRAPIXAI_AI_URL hostname must be listed in DRAPIXAI_AI_ALLOWED_HOSTS');
    }
  } catch {
    // The URL format failure is reported by requireHttpsUrl.
  }
  requireHttpsUrl('DRAPIXAI_WEB_BASE_URL');
  const databaseUrl = process.env.DATABASE_URL || '';
  if (!hasStrictDatabaseTransport(databaseUrl)) {
    weak.push('DATABASE_URL must use PostgreSQL with sslmode=require and sslaccept=strict');
  }
  const storageEndpoint = (process.env.S3_ENDPOINT || '').trim();
  if (storageEndpoint) requireHttpsUrl('S3_ENDPOINT');
  const storageEncryption = requireValue('DRAPIXAI_S3_SERVER_SIDE_ENCRYPTION');
  if (storageEncryption && !['AES256', 'aws:kms'].includes(storageEncryption)) {
    weak.push('DRAPIXAI_S3_SERVER_SIDE_ENCRYPTION must equal AES256 or aws:kms');
  }
  if (storageEncryption === 'aws:kms') requireValue('DRAPIXAI_S3_KMS_KEY_ID');
  requireExact('DRAPIXAI_REQUIRE_GARMENT_CACHE', '1');
  requireExact('DRAPIXAI_GARMENT_APPROVAL_REQUIRED', '1');
  requireExact('DRAPIXAI_SDK_PREFER_ORIGINAL_GARMENT_FOR_TRYON', '0');
  requireExact('DRAPIXAI_SDK_GENERATION_SOURCE', 'cache');
  requireExact('DRAPIXAI_GARMENT_CACHE_VERSION', STOCK_UPPER_CACHE);
  if (productionProfileConfigured()) {
    requireExact('DRAPIXAI_PRODUCTION_AI_PROFILE', DRAP_PROFILE);
    requireExact('DRAPIXAI_DRAP_PACKAGE_SHA256', DRAP_STANDARD);
    if (process.env.DRAPIXAI_EXPECTED_STOCK_FASHN_PROFILE_SHA256 !== undefined) weak.push('Legacy stock profile in production');
  } else if (process.env.DRAPIXAI_EXPECTED_STOCK_FASHN_PROFILE_SHA256 !== undefined
    && process.env.DRAPIXAI_EXPECTED_STOCK_FASHN_PROFILE_SHA256 !== STOCK_UPPER_PROFILE) {
    weak.push('DRAPIXAI_EXPECTED_STOCK_FASHN_PROFILE_SHA256 differs from the stock upper-body release');
  }
  requireExact('DRAPIXAI_ENABLE_LEGACY_ASYNC_RENDER', '0');
  requireExact('DRAPIXAI_ALLOW_LOCAL_STORAGE_FALLBACK', '0');
  requireExact('DRAPIXAI_AUTO_REJECT_BAD_RESULTS', '1');
  requireExact('DRAPIXAI_ENABLE_LOWER_BODY', '0');
  requireExact('DRAPIXAI_EXCELLENT_LATENCY_MS', '10000');
  requireExact('DRAPIXAI_MAX_PUBLISHABLE_LATENCY_MS', '12000');
  requireNumberAtLeast('DRAPIXAI_EXCELLENT_QUALITY_SCORE', 0.95);
  requireNumberAtLeast('DRAPIXAI_MIN_PUBLISHABLE_QUALITY_SCORE', 0.95);
  if (shopifyEnabled) {
    requireSecret('SHOPIFY_API_KEY', 16);
    requireSecret('SHOPIFY_API_SECRET', 32);
    requireSecret('DRAPIXAI_SHOPIFY_STATE_SECRET', 32);
    requireHttpsUrl('DRAPIXAI_PUBLIC_API_BASE_URL');
    requireHttpsUrl('DRAPIXAI_WEB_BASE_URL');
    const encryptionKey = Buffer.from(process.env.DRAPIXAI_SHOPIFY_TOKEN_ENCRYPTION_KEY || '', 'base64');
    if (encryptionKey.length !== 32) weak.push('DRAPIXAI_SHOPIFY_TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes');
  }

  if (configuredOrigins.length === 0 || configuredOrigins.includes('*')) {
    weak.push('DRAPIXAI_CORS_ORIGINS must list explicit production origins');
  }
  for (const origin of configuredOrigins) {
    try {
      const parsed = new URL(origin);
      if (parsed.protocol !== 'https:' || parsed.origin !== origin.replace(/\/+$/, '')) {
        weak.push(`DRAPIXAI_CORS_ORIGINS contains an insecure or invalid origin: ${origin}`);
      }
    } catch {
      weak.push(`DRAPIXAI_CORS_ORIGINS contains an invalid origin: ${origin}`);
    }
  }
  if ((process.env.DRAPIXAI_ALLOW_SDK_DOMAIN_AUTO_BIND || '0') === '1') {
    weak.push('DRAPIXAI_ALLOW_SDK_DOMAIN_AUTO_BIND must be disabled in production');
  }
  if ((process.env.DRAPIXAI_ALLOW_LEGACY_API_KEYS || '0') === '1') {
    weak.push('DRAPIXAI_ALLOW_LEGACY_API_KEYS must be disabled in production');
  }
  if (missing.length > 0 || weak.length > 0) {
    throw new Error(`PRODUCTION_CONFIG_INVALID missing=${missing.join(',') || 'none'} weak=${weak.join(';') || 'none'}`);
  }
};

requireProductionConfig();
if (process.env.NODE_ENV === 'production' && !stagingMailDisabled()) assertSmtpConfiguration();
assertAiMtlsConfiguration();
if (process.env.NODE_ENV === 'production' && process.env.DRAPIXAI_TRYON_INTAKE_ENABLED !== '0') admissionEpoch();
assertStripeEnvironment();
assertRazorpayEnvironment();

const localDevOrigins = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3001',
  'http://localhost:5055',
  'http://127.0.0.1:5055',
];

const allowedOrigins = Array.from(
  new Set(
    process.env.NODE_ENV === 'production'
      ? configuredOrigins
      : [...configuredOrigins, ...localDevOrigins]
  )
);
const verifiedStorefrontOrigins = createVerifiedStorefrontOriginCache(prisma, {
  shopifyEnabled,
  ttlMs: Number(process.env.DRAPIXAI_CORS_CACHE_TTL_MS || 30_000),
});

const allowAnyOrigin = allowedOrigins.includes('*');
const trustProxy = (process.env.DRAPIXAI_TRUST_PROXY || '').trim();
function hasMonitoringCredential(header: string | undefined) {
  const expected = Buffer.from(process.env.DRAPIXAI_METRICS_TOKEN || '');
  const supplied = Buffer.from((header || '').replace(/^Bearer\s+/i, ''));
  return expected.length >= 32 && supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}
const aiServiceHeaders: Record<string, string> = {};
if (process.env.DRAPIXAI_AI_SERVICE_TOKEN) {
  aiServiceHeaders['x-drapixai-service-token'] = process.env.DRAPIXAI_AI_SERVICE_TOKEN;
}
async function readGpuQueueDepth(): Promise<number> {
  const response = await aiFetch(`${aiBaseUrl}/internal/queue-depth`, {
    headers: aiServiceHeaders,
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error('AI_QUEUE_DEPTH_UNAVAILABLE');
  const payload = await response.json() as { depth?: unknown } | null;
  if (typeof payload?.depth !== 'number') throw new Error('AI_QUEUE_DEPTH_INVALID');
  return payload.depth;
}

const sdkExposedHeaders = [
  'x-drapixai-reservation-id',
  'x-drapixai-delivery-nonce',
  'x-drapixai-tryon-result-id',
  'x-drapixai-engine',
  ...stockFashnHeaders,
  'x-drapixai-quality-score',
  'x-drapixai-candidate-count',
  'x-drapixai-warnings',
  'x-drapixai-processing-ms',
  'x-drapixai-latency-ms',
  'x-drapixai-latency-target-ms',
  'x-drapixai-timing-json',
  'x-drapixai-quality-json',
  'x-drapixai-confidence-badge',
  'x-drapixai-product-accuracy-json',
  'x-drapixai-quality-mode',
  'x-drapixai-quality-profile',
  'x-drapixai-garment-source',
  'x-drapixai-garment-cache-status',
  'x-drapixai-garment-cache-version',
  'x-drapixai-media-retention',
  'x-drapixai-training-use',
];

app.disable('x-powered-by');
if (trustProxy) {
  app.set('trust proxy', trustProxy === '1' ? 1 : trustProxy);
}
// Loading the SDK is optional. Normal requests never wait for the collector.
const traceEndpoint = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
const slowTracer: ReturnType<typeof import('./lib/slow-tracing').createSlowRequestTracer> | undefined =
  traceEndpoint ? require('./lib/slow-tracing').createSlowRequestTracer(traceEndpoint) : undefined;
app.use((req, res, next) => {
  const start = slowTracer ? performance.now() : 0;
  res.once('finish', () => {
    const path = req.originalUrl.split('?')[0];
    observeHttpResponse(req.method, path, res.statusCode, req.route?.path);
    slowTracer?.observe(req.method, path, req.route?.path, res.statusCode,
      performance.timeOrigin + start, performance.timeOrigin + performance.now());
  });
  next();
});
app.use(helmet());
// Keep signed bytes outside the general JSON parser and browser CORS path.
mountEmailWebhook(app, prisma);
app.use('/billing/webhooks/stripe', express.raw({ type: 'application/json', limit: '1mb' }), stripeWebhookRouter);
app.use('/billing/webhooks/razorpay', express.raw({ type: 'application/json', limit: '128kb', inflate: false }), razorpayWebhookRouter);
if (shopifyEnabled) {
  app.use('/shopify', shopifyEmbeddedRoutes);
  app.use('/shopify', shopifyStorefrontRoutes);
  app.use('/shopify/webhooks', express.raw({ type: 'application/json', limit: '2mb' }), shopifyWebhookRoutes);
}
app.use(cors<Request>((req, options) => options(null, {
  async origin(origin, callback) {
    if (allowAnyOrigin || !origin || allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    try {
      const parsedOrigin = new URL(origin);
      if (process.env.NODE_ENV === 'production' && parsedOrigin.protocol !== 'https:') {
        callback(new Error('CORS_HTTPS_REQUIRED'));
        return;
      }
      if (isStorefrontBrowserPath(req.path) && !parsedOrigin.port && parsedOrigin.origin === origin && await verifiedStorefrontOrigins.allows(parsedOrigin.origin)) {
        callback(null, true);
        return;
      }
    } catch {
      // Reject invalid or unverified origins below.
    }
    callback(new Error('CORS_ORIGIN_NOT_ALLOWED'));
  },
  exposedHeaders: sdkExposedHeaders,
})));
app.use('/events', express.json({ limit: '16kb' }));
app.use('/performance/home', express.json({ limit: '1kb' }));
app.use(express.json({ limit: '512kb' }));
app.use(inputValidationMiddleware);

app.use('/auth/terms', accountTermsRoutes);
app.use('/auth', authRoutes);
app.use('/v1', v1Routes);
app.use('/sdk', sdkRoutes);
app.use('/analytics', analyticsRoutes);
app.use('/account', accountRoutes);
app.use('/billing', billingRoutes);
app.use('/admin', adminRoutes);
if (shopifyEnabled) app.use('/shopify', shopifyRoutes);
else app.get('/shopify/status', ...disabledShopifyStatus);
app.use('/', publicRoutes);

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.get('/ready', async (req, res) => {
  let databaseReady = false;
  let redisReady = false;
  const inferenceEnabled = isTryOnIntakeEnabled();
  let aiReady = false;
  let databaseError: string | null = null;
  let aiStatus: ({ status?: string } & Record<string, unknown>) | null = null;

  await Promise.all([
    (async () => {
      try {
        await withOperationTimeout(
          Promise.all([
            prisma.$queryRaw`SELECT "customerId" FROM "User" LIMIT 0`,
            prisma.apiKey.findFirst({ select: { kind: true } }),
            prisma.verificationCode.findFirst({ select: { attemptCount: true } }),
            ...(emailDeliveryEnabled ? [
              prisma.emailDeliveryEvent.findFirst({ select: { webhookId: true } }),
              prisma.emailRecipientSuppression.findFirst({ select: { recipientHash: true } }),
            ] : []),
          ]),
          3000,
          'DATABASE_READY_TIMEOUT',
        );
        databaseReady = true;
      } catch (error: any) {
        databaseError = error?.message || 'DATABASE_QUERY_FAILED';
      }
    })(),
    (async () => {
      try {
        redisReady = await redis.run(async client => (await client.ping()) === 'PONG'
          && (!inferenceEnabled || await isTryOnAdmissionAcknowledged(client)), 'REDIS_READY_TIMEOUT');
      } catch {
        redisReady = false;
      }
    })(),
    (async () => {
      if (!inferenceEnabled || !aiBaseUrl) return;
      try {
        const response = await aiFetch(`${aiBaseUrl}/ready`, {
          headers: aiServiceHeaders,
          signal: AbortSignal.timeout(3000),
        });
        aiStatus = await response.json() as ({ status?: string } & Record<string, unknown>);
        aiReady = response.ok && servingWorkerReady(aiStatus);
        if (!aiReady && aiStatus?.status === 'ready') aiStatus = { status: 'engine_mismatch' };
      } catch (error: any) {
        aiReady = false;
        aiStatus = {
          status: 'unreachable',
          error: error?.message || 'AI_READY_CHECK_FAILED',
        };
      }
    })(),
  ]);

  const ready = databaseReady && redisReady && (!inferenceEnabled || aiReady);
  const exposeReadyDetails = process.env.NODE_ENV !== 'production' ||
    (process.env.DRAPIXAI_EXPOSE_READY_DETAILS === '1' && hasMonitoringCredential(req.headers.authorization));
  const payload = exposeReadyDetails ? {
    status: ready ? 'ready' : 'not_ready',
    checks: {
      database: {
        ready: databaseReady,
        error: databaseError,
      },
      redis: redisReady,
      inferenceEnabled,
      ai: aiStatus,
      storage: getStorageSummary(),
    },
  } : {
    status: ready ? 'ready' : 'not_ready',
    checks: {
      database: databaseReady,
      redis: redisReady,
      inferenceEnabled,
      ai: aiReady,
    },
  };
  res.status(ready ? 200 : 503).json(payload);
});

app.get('/internal/metrics', async (req, res) => {
  if (!hasMonitoringCredential(req.headers.authorization)) {
    return res.status(404).json({ error: 'NOT_FOUND' });
  }
  try {
    const monitorGpu = isTryOnIntakeEnabled() || process.env.DRAPIXAI_GPU_QUEUE_MONITORING_ENABLED !== '0';
    const metrics = await renderOperationalMetrics(prisma, {
      zCard: key => redis.run(client => client.zCard(key)),
      hLen: key => redis.run(client => client.hLen(key)),
    }, monitorGpu ? readGpuQueueDepth : null);
    res.type('text/plain; version=0.0.4; charset=utf-8').send(metrics);
  } catch (error) {
    console.error('Operational metrics collection failed:', formatLogError(error));
    res.status(503).json({ error: 'METRICS_UNAVAILABLE' });
  }
});

app.use((req: Request, res: Response) => {
  res.status(404).json({ error: 'NOT_FOUND' });
});

app.use((error: Error & { status?: number; statusCode?: number; type?: string }, req: Request, res: Response, _next: NextFunction) => {
  const rawStatus = Number(error.status || error.statusCode || 500);
  let status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;

  let code = status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_FAILED';
  if (error.message === 'CORS_ORIGIN_NOT_ALLOWED') {
    code = 'CORS_ORIGIN_NOT_ALLOWED';
    status = 403;
  }
  if (error.message === 'CORS_HTTPS_REQUIRED') {
    code = 'CORS_HTTPS_REQUIRED';
    status = 403;
  }
  if (error.type === 'entity.parse.failed') code = 'INVALID_JSON';
  if (error.type === 'entity.too.large') code = 'REQUEST_TOO_LARGE';

  if (status >= 500) {
    console.error('API request failed:', {
      code,
      path: req.path,
      method: req.method,
      message: formatLogError(error),
    });
  }

  res.status(status).json({ error: code });
});

// Only private sandbox APIs may pause database maintenance. Live APIs keep
// their schedules even if registration is temporarily closed.
const idleCronsDisabled = process.env.DRAPIXAI_DISABLE_IDLE_CRONS === '1' && process.env.DRAPIXAI_PUBLIC_REGISTRATION_ENABLED !== '1';
if (idleCronsDisabled && process.env.DRAPIXAI_API_ENVIRONMENT === 'sandbox') {
  console.log('Idle database crons disabled for private staging scale-to-zero.');
} else {
  if (emailDeliveryEnabled) {
    cron.schedule('*/15 * * * *', withMaintenanceLease('email-event-retention', () => purgeExpiredEmailEvents(prisma)));
  }

  // Catch up after downtime. Each nonempty India calendar month is issued once.
  cron.schedule('* * * * *', withMaintenanceLease('monthly-api-bills', () => issueMonthlyApiBills(prisma)));
  cron.schedule('* * * * *', withMaintenanceLease('unconfirmed-deliveries', () => releaseMissedDeliveries(prisma)));
  cron.schedule('* * * * *', withMaintenanceLease('tryon-reconciliation', () => reconcileTryOns(prisma)));

  cron.schedule('* * * * *', withMaintenanceLease('catalog-feed-imports', () => processFeedImports(prisma)));

  cron.schedule('0 0 * * *', withMaintenanceLease('trial-expiry', () => prisma.$executeRaw`
    UPDATE "User" SET "planType" = 'expired',
      "subscriptionStatus" = CASE WHEN "subscriptionStatus" = 'trialing' THEN 'trial_expired' ELSE "subscriptionStatus" END
    WHERE "planType" IN ('trial', 'trial_public_v1') AND "trialExpiresAt" < ${new Date()}
  `));

  cron.schedule('*/15 * * * *', withMaintenanceLease('tryon-retention', async () => {
    const summary = await runTryOnReviewRetention(prisma, {
      retentionDays: reviewRetentionDays,
      batchSize: reviewRetentionBatchSize,
    }).catch((error) => {
      console.error('Scheduled try-on review retention failed:', formatLogError(error));
      return null;
    });
    if (summary?.failures.length) {
      console.error('Scheduled try-on review retention completed with failures:', summary.failures.length);
    }
  }));

  cron.schedule('* * * * *', async () => {
    await processPendingWebhookDeliveries(prisma).catch((error) => {
      console.error('Scheduled webhook delivery failed:', formatLogError(error));
    });
  });

  cron.schedule('35 2 * * *', withMaintenanceLease('idempotency-retention', () =>
    prisma.apiIdempotencyRecord.deleteMany({ where: { expiresAt: { lt: new Date() } } })));

  if (deliveryRetention.emailDays || deliveryRetention.webhookDays) {
    cron.schedule('*/15 * * * *', withMaintenanceLease('delivery-retention', () => purgeDeliveryMetadata(prisma, deliveryRetention)));
  }

  if (shopifyEnabled) {
    // Cleanup/recovery must continue with intake paused or auto-preparation off.
    cron.schedule('* * * * *', async () => {
      await recoverShopifyPreparationJobs(prisma).catch(error => console.error('Shopify preparation recovery failed:', formatLogError(error)));
    });
    cron.schedule('*/15 * * * *', async () => {
      await processPendingShopifySyncs(prisma).catch(error => console.error('Scheduled Shopify sync failed:', formatLogError(error)));
    });
    if (shopifyAutoPrepare) {
      cron.schedule('* * * * *', async () => {
        await processShopifyCatalogPreparationBatch(prisma, shopifyPreparationBatchSize).catch((error) => {
          console.error('Scheduled Shopify preparation failed:', formatLogError(error));
        });
      });
    }
  }

  if (!stagingMailDisabled()) startTrialNotifications();
}

// Local upload cleanup and one-time bootstrap must also run on idle staging.
cron.schedule('*/5 * * * *', () => {
  try {
    cleanupExpiredUploadFiles();
  } catch (error) {
    console.error('Transient upload cleanup failed:', formatLogError(error));
  }
});

ensureAdminUser().catch((error) => {
  console.error('Admin bootstrap failed:', formatLogError(error));
});

const PORT = process.env.PORT || 8000;
const bindHost = process.env.DRAPIXAI_API_BIND_HOST?.trim();
if (bindHost) {
  app.listen(Number(PORT), bindHost, () => console.log(`API listening on ${bindHost}:${PORT}`));
} else {
  app.listen(PORT, () => console.log(`API running on ${PORT}`));
}
