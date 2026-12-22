import { stockSkuApproved } from '../lib/stock-fashn-receipt';
import crypto from 'crypto';
import { isPublicRemoteUrl } from '../lib/network-address';
import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import sdkRoutes from './sdk';
import {
  getApiEnvironment,
  issuePublicApiToken,
  isStorefrontProductAllowed,
  resolveActiveApiKey,
  resolvePublicApiToken,
} from '../lib/api-key-auth';
import { createRateLimitMiddleware, rateLimitRouteKey } from '../lib/rate-limit';
import { getPlanAccessContext } from '../lib/plans';
import { meteredEnabled, meteredPeriod, meteredTerms } from '../lib/metered-api';
import { getUserQuotaUsage } from '../lib/usage';
import { appendSecurityAudit } from '../lib/audit-log';
import {
  createWebhookSecret,
  encryptWebhookSecret,
} from '../services/webhooks';
import { spend } from '../lib/developer-spend';
import { PUBLIC_TRYON_ROUTE, PublicTryOnReceipt, publicTryOnReceiptOwner } from '../lib/public-tryon-completion';
import { formatLogError } from '../lib/security';
import { requireTryOnIntake } from '../lib/tryon-intake';
import { previewService } from '../services/preview-recovery';
import { confirmDelivery } from '../lib/quota-reservations';
import openApiV1 from '../openapi/v1';

const router = Router();
const TOKEN_SCOPES = new Set(['api:tryon', 'api:usage', 'api:webhooks']);
const WEBHOOK_EVENTS = new Set(['tryon.completed', 'tryon.rejected']);
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

const requestIdMiddleware = (req: any, res: any, next: any) => {
  const supplied = String(req.headers['x-request-id'] || '').trim();
  const requestId = /^[A-Za-z0-9._:-]{8,128}$/.test(supplied) ? supplied : crypto.randomUUID();
  req.publicApiRequestId = requestId;
  res.setHeader('DrapixAI-Request-Id', requestId);
  res.setHeader('Cache-Control', 'no-store, private');
  next();
};

const errorEnvelopeMiddleware = (req: any, res: any, next: any) => {
  const originalJson = res.json.bind(res);
  res.json = (body: any) => {
    if (res.statusCode >= 400 && typeof body?.error === 'string') {
      return originalJson({
        error: {
          code: body.error.replace(/[^A-Za-z0-9_]+/g, '_').toUpperCase(),
          message: String(body.message || body.error),
          request_id: req.publicApiRequestId,
          ...(body.reason ? { reason: body.reason } : {}),
        },
        ...(body.tryOnResultId ? { tryon_id: String(body.tryOnResultId) } : {}),
      });
    }
    return originalJson(body);
  };
  next();
};

const serverKeyAuth = async (req: any, res: any, next: any) => {
  try {
    const apiKey = await resolveActiveApiKey(prisma, req.headers.authorization);
    const scopes = new Set(String(apiKey?.scopes || '').split(',').filter(Boolean));
    if (!apiKey || apiKey.kind !== 'manual' || !scopes.has('api:token:issue')) {
      return res.status(401).json({ error: 'SERVER_API_KEY_REQUIRED' });
    }
    const user = await prisma.user.findUnique({ where: { id: apiKey.userId } });
    if (!user) return res.status(401).json({ error: 'SERVER_API_KEY_REQUIRED' });
    req.apiKey = apiKey;
    req.user = user;
    next();
  } catch (error) {
    console.error('Public API server-key authentication error:', formatLogError(error));
    res.status(500).json({ error: 'AUTHENTICATION_FAILED' });
  }
};

const accessTokenAuth = async (req: any, res: any, next: any) => {
  try {
    const credential = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const resolved = await resolvePublicApiToken(prisma, credential);
    if (!resolved) return res.status(401).json({ error: 'PUBLIC_API_ACCESS_TOKEN_REQUIRED' });
    const user = await prisma.user.findUnique({ where: { id: resolved.apiKey.userId } });
    if (!user) return res.status(401).json({ error: 'PUBLIC_API_ACCESS_TOKEN_REQUIRED' });
    req.apiKey = resolved.apiKey;
    req.user = user;
    req.publicApiScopes = resolved.scopes;
    req.publicApiContext = resolved.context;
    next();
  } catch (error) {
    console.error('Public API access-token authentication error:', formatLogError(error));
    res.status(500).json({ error: 'AUTHENTICATION_FAILED' });
  }
};

const requireScope = (scope: string) => (req: any, res: any, next: any) => {
  if (!Array.isArray(req.publicApiScopes) || !req.publicApiScopes.includes(scope)) {
    return res.status(403).json({ error: 'API_SCOPE_DENIED', message: `Required scope: ${scope}` });
  }
  next();
};

const serverKeyRateLimit = createRateLimitMiddleware(
  Number(process.env.DRAPIXAI_SERVER_KEY_RATE_LIMIT || 120),
  RATE_LIMIT_WINDOW_MS,
  (req: any) => `public-api:server-key:${req.apiKey?.id || 'unknown'}:${rateLimitRouteKey(req)}`,
);
const apiKeyRateLimit = createRateLimitMiddleware(
  Number(process.env.DRAPIXAI_API_KEY_RATE_LIMIT || 600),
  RATE_LIMIT_WINDOW_MS,
  (req: any) => `public-api:key:${req.apiKey?.id || 'unknown'}:${rateLimitRouteKey(req)}`,
);
const tenantRateLimit = createRateLimitMiddleware(
  Number(process.env.DRAPIXAI_TENANT_RATE_LIMIT || 1200),
  RATE_LIMIT_WINDOW_MS,
  (req: any) => `public-api:tenant:${req.user?.id || 'unknown'}:${rateLimitRouteKey(req)}`,
);

const isSafeWebhookUrl = (value: unknown) => {
  return isPublicRemoteUrl(String(value || ''));
};

const replayIdempotentResult = async (req: any, res: any, record: any) => {
  if (!record.tryOnResultId) return false;
  const result = await prisma.tryOnResult.findFirst({
    where: { id: record.tryOnResultId, userId: req.user.id, apiKeyId: req.apiKey.id },
  });
  if (!result || !isStorefrontProductAllowed(req.publicApiContext, result.productId)) return false;
  if (record.responseStatus === 422 || result.status === 'rejected') {
    res.status(422).json({
      error: 'TRYON_RESULT_NOT_PUBLISHABLE',
      message: 'This idempotent request completed, but its result was not publishable.',
      tryOnResultId: result.id,
    });
    return true;
  }
  // Current shopper outputs are transient. A completed request cannot replay older retained pixels.
  return false;
};

router.use(requestIdMiddleware);
router.use(errorEnvelopeMiddleware);
router.use(createRateLimitMiddleware(300, 15 * 60 * 1000));

router.get('/openapi.json', (_req, res) => res.json(openApiV1));

router.post('/tokens', serverKeyAuth, serverKeyRateLimit, async (req: any, res) => {
  if (req.headers.origin || req.headers['sec-fetch-site']) return res.status(403).json({ error: 'SERVER_REQUEST_REQUIRED' });
  const requestedScopes = Array.isArray(req.body?.scopes) ? req.body.scopes.map(String) : ['api:tryon'];
  const productIds = Array.isArray(req.body?.product_ids)
    ? [...new Set<string>(req.body.product_ids.map((value: unknown) => String(value || '').trim()).filter(Boolean))]
    : [];
  if (requestedScopes.length === 0 || requestedScopes.some((scope: string) => !TOKEN_SCOPES.has(scope))) {
    return res.status(400).json({ error: 'INVALID_API_SCOPES' });
  }
  if (productIds.length > 50 || productIds.some((id) => id.length > 160)) {
    return res.status(400).json({ error: 'INVALID_PRODUCT_SCOPE' });
  }
  if (requestedScopes.includes('api:tryon') && productIds.length === 0) {
    return res.status(400).json({ error: 'PRODUCT_SCOPE_REQUIRED' });
  }
  const keyScopes = new Set(String(req.apiKey.scopes || '').split(',').filter(Boolean));
  if (requestedScopes.some((scope: string) => !keyScopes.has(scope))) {
    return res.status(403).json({ error: 'API_SCOPE_DENIED' });
  }
  if (productIds.length > 0) {
    const readyMatches = await prisma.garmentMatch.findMany({
      where: { userId: req.user.id, status: 'confirmed', confirmedProductId: { in: productIds } },
      select: { confirmedProductId: true, garmentId: true },
    });
    const garments = await prisma.garment.findMany({
      where: { userId: req.user.id, garmentId: { in: readyMatches.map(match => match.garmentId) } },
      select: { garmentId: true, status: true, garmentType: true, cacheKey: true },
    });
    const approved = new Set(garments.filter(stockSkuApproved).map(garment => garment.garmentId));
    const ready = new Set(readyMatches.filter(match => approved.has(match.garmentId)).map(match => match.confirmedProductId));
    const unavailable = productIds.filter((id) => !ready.has(id));
    if (unavailable.length > 0) return res.status(409).json({ error: 'PRODUCT_NOT_DRAPIXAI_READY', product_ids: unavailable });
  }
  const environment = getApiEnvironment();
  const token = issuePublicApiToken({
    apiKeyId: req.apiKey.id,
    userId: req.user.id,
    scopes: requestedScopes,
    productIds,
    environment,
  });
  await appendSecurityAudit(prisma, {
    actorUserId: req.user.id,
    actorRole: req.user.role,
    action: 'public_api.token_issued',
    targetType: 'api_key',
    targetId: req.apiKey.id,
    requestId: req.publicApiRequestId,
    ip: req.ip,
    metadata: { environment, scopes: requestedScopes.join(','), productCount: productIds.length },
  });
  res.json({ access_token: token, token_type: 'Bearer', expires_in: 900, environment, scopes: requestedScopes, product_ids: productIds });
});

router.get('/usage', accessTokenAuth, apiKeyRateLimit, tenantRateLimit, requireScope('api:usage'), async (req: any, res) => {
  const plan = getPlanAccessContext(req.user);
  if (plan.normalizedPlan === 'api_metered') {
    const { periodStart, periodEnd } = meteredPeriod();
    const {currency,unitMinor} = await meteredTerms(prisma,req.user.id);
    if (req.apiKey.fundingMode) {
      const { spent, held } = await spend(prisma, req.user.id, req.apiKey.id, new Date());
      return res.json({ environment: getApiEnvironment(), billing_mode: req.apiKey.fundingMode,
        quality: req.apiKey.serviceQuality, currency, unit_amount_minor: unitMinor, period_start: periodStart, period_end: periodEnd,
        budget_minor: req.apiKey.monthlyLimitMinor, spent_minor: spent, reserved_minor: held,
        remaining_budget_minor: Math.max(0, req.apiKey.monthlyLimitMinor - spent - held) });
    }
    const bill = await prisma.apiUsageBill.findUnique({ where: { userId_periodStart: { userId: req.user.id, periodStart } } });
    const pending = await prisma.usageReservation.count({ where: { userId: req.user.id, meteredUnitMinor: { not: null }, status: 'reserved' } });
    return res.json({ environment: getApiEnvironment(), billing_mode: 'monthly_metered', active: meteredEnabled(),
      period: periodStart.toISOString() + '/' + periodEnd.toISOString(), period_start: periodStart, period_end: periodEnd,
      approved_tryons: bill?.units ?? 0, reserved_tryons: pending, quota: null, remaining: null,
      currency, unit_amount_minor: unitMinor, accrued_amount_minor: bill?.amountMinor ?? 0 });
  }
  const { used, reserved, purchasedCredits = 0, nextCreditExpiry, period: usagePeriod } = await getUserQuotaUsage(prisma, req.user.id);
  res.json({
    environment: getApiEnvironment(),
    period: usagePeriod
      ? `${usagePeriod.periodStart.toISOString()}/${usagePeriod.periodEnd.toISOString()}`
      : null,
    period_start: usagePeriod?.periodStart.toISOString() || null,
    period_end: usagePeriod?.periodEnd.toISOString() || null,
    approved_tryons: used,
    reserved_tryons: reserved,
    quota: plan.quota,
    purchased_credits: purchasedCredits, next_credit_expiry: nextCreditExpiry,
    remaining: Math.max(0, plan.quota - used - reserved) + purchasedCredits,
    active: plan.active,
  });
});

router.post('/queue', accessTokenAuth, apiKeyRateLimit, tenantRateLimit, requireScope('api:tryon'), requireTryOnIntake, (req, res, next) => {
  req.url = '/queue';
  sdkRoutes(req, res, next);
});

router.post('/tryons', accessTokenAuth, apiKeyRateLimit, tenantRateLimit, requireScope('api:tryon'), requireTryOnIntake, async (req: any, res: any, next) => {
  const idempotencyKey = String(req.headers['idempotency-key'] || '').trim();
  if (!/^[A-Za-z0-9._:-]{16,128}$/.test(idempotencyKey)) {
    return res.status(400).json({ error: 'VALID_IDEMPOTENCY_KEY_REQUIRED' });
  }
  const keyHash = crypto.createHash('sha256').update(idempotencyKey).digest('hex');
  const record = await prisma.apiIdempotencyRecord.findUnique({
    where: { userId_route_keyHash: { userId: req.user.id, route: PUBLIC_TRYON_ROUTE, keyHash } },
  });
  if (record && record.apiKeyId !== req.apiKey.id) return res.status(409).json({ error: 'IDEMPOTENCY_CONFLICT' });
  if (record?.state === 'completed') {
    if (await replayIdempotentResult(req, res, record)) return;
    return res.status(409).json({
      error: 'IDEMPOTENT_RESPONSE_NOT_RETAINED',
      message: 'This request already completed. DrapixAI does not retain shopper preview bytes; use the original response or create a new logical try-on with a new key.',
    });
  }
  const inProgress = () => {
    res.setHeader('Retry-After', '2');
    return res.status(409).json({ error: 'IDEMPOTENT_REQUEST_IN_PROGRESS' });
  };
  // A duplicate can retrieve its existing receipt without another upload.
  if (req.headers['x-drapixai-eligibility'] !== 'adult') {
    return res.status(403).json({error:'ADULT_DECLARATION_REQUIRED'});
  }
  const now = new Date();
  const expiresAt = new Date(now.getTime() + IDEMPOTENCY_TTL_MS);
  let receipt: PublicTryOnReceipt;
  if (record) {
    if (record.state !== 'failed' && (record.state !== 'processing' || record.expiresAt > now)) return inProgress();
    const claimed = await prisma.apiIdempotencyRecord.updateMany({
      where: { id: record.id, state: record.state, expiresAt: record.expiresAt },
      data: { apiKeyId: req.apiKey.id, state: 'processing', responseStatus: null, tryOnResultId: null, expiresAt },
    });
    if (claimed.count !== 1) return inProgress();
    receipt = { id: record.id, userId: req.user.id, apiKeyId: req.apiKey.id, expiresAt };
  } else {
    try {
      receipt = await prisma.apiIdempotencyRecord.create({
        data: {
          userId: req.user.id,
          apiKeyId: req.apiKey.id,
          route: PUBLIC_TRYON_ROUTE,
          keyHash,
          expiresAt,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return inProgress();
      throw error;
    }
  }

  res.locals.publicTryOnReceipt = receipt;
  res.once('finish', () => {
    // Only reusable failures belong here. Results and their webhooks commit
    // before the SDK responds, and ambiguous dispatches retain their claim.
    if (res.statusCode < 400 || res.locals.publicTryOnOutcomePending) return;
    void prisma.apiIdempotencyRecord.updateMany({
      where: publicTryOnReceiptOwner(receipt),
      data: { state: 'failed', responseStatus: res.statusCode },
    }).catch((error) => console.error('Public API failure receipt error:', formatLogError(error)));
  });

  req.url = '/tryon';
  sdkRoutes(req, res, next);
});

router.post('/tryons/recover', accessTokenAuth, apiKeyRateLimit, tenantRateLimit, requireScope('api:tryon'), (req, res, next) => {
  res.locals.publicRecovery = true;
  req.url = '/tryon-recovery';
  sdkRoutes(req, res, next);
});

router.post('/tryons/:id/confirm', accessTokenAuth, apiKeyRateLimit, tenantRateLimit, requireScope('api:tryon'), async (req: any, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ok = /^[1-9]\d{0,9}$/.test(req.params.id) && await confirmDelivery(prisma, req.user.id, req.apiKey.id,
    Number(req.params.id), req.body?.proof, product => isStorefrontProductAllowed(req.publicApiContext, product));
  if (ok) await previewService(req.app)?.confirm(prisma, req.user.id, req.apiKey.id, Number(req.params.id))
    .catch(() => console.error('PREVIEW_CONFIRMATION_UNAVAILABLE'));
  return ok ? res.status(204).end() : res.status(404).json({ error: 'DELIVERY_NOT_FOUND' });
});

router.get('/tryons/:id', accessTokenAuth, apiKeyRateLimit, tenantRateLimit, requireScope('api:tryon'), async (req: any, res) => {
  const id = Number(req.params.id);
  const result = await prisma.tryOnResult.findFirst({ where: { id, userId: req.user.id } });
  if (!result || !isStorefrontProductAllowed(req.publicApiContext, result.productId)) return res.status(404).json({ error: 'TRYON_NOT_FOUND' });
  res.json({
    id: String(result.id),
    product_id: result.productId,
    status: result.status,
    engine: result.engine,
    quality_score: result.qualityScore,
    candidate_count: result.candidateCount,
    processing_ms: result.processingMs,
    latency_ms: result.latencyMs,
    warnings: result.warnings,
    created_at: result.createdAt.toISOString(),
  });
});

router.get('/webhook-endpoints', accessTokenAuth, apiKeyRateLimit, tenantRateLimit, requireScope('api:webhooks'), async (req: any, res) => {
  const cursor = req.query.cursor;
  let after;
  if (cursor !== undefined) {
    const found = typeof cursor === 'string' && /^(\d{1,15}):([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.exec(cursor);
    if (!found) return res.status(400).json({ error: 'INVALID_CURSOR' });
    const createdAt = new Date(Number(found[1]));
    after = { OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: found[2] } }] };
  }
  const endpoints = await prisma.webhookEndpoint.findMany({
    where: { userId: req.user.id, ...after },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 51,
    select: { id: true, url: true, events: true, isActive: true, createdAt: true },
  });
  const last = endpoints[49];
  res.json({ next_cursor: endpoints.length > 50 ? `${last.createdAt.getTime()}:${last.id}` : null,
    data: endpoints.slice(0, 50).map((endpoint) => ({
    id: endpoint.id,
    url: endpoint.url,
    events: endpoint.events.split(','),
    active: endpoint.isActive,
    created_at: endpoint.createdAt.toISOString(),
  })) });
});

router.post('/webhook-endpoints', accessTokenAuth, apiKeyRateLimit, tenantRateLimit, requireScope('api:webhooks'), async (req: any, res) => {
  if (req.headers.origin || req.headers['sec-fetch-site']) return res.status(403).json({ error: 'SERVER_REQUEST_REQUIRED' });
  const url = String(req.body?.url || '').trim();
  const events = Array.isArray(req.body?.events) ? [...new Set<string>(req.body.events.map(String))] : [];
  if (!isSafeWebhookUrl(url)) return res.status(400).json({ error: 'INVALID_WEBHOOK_URL' });
  if (events.length === 0 || events.some((event) => !WEBHOOK_EVENTS.has(event))) {
    return res.status(400).json({ error: 'INVALID_WEBHOOK_EVENTS' });
  }
  const secret = createWebhookSecret();
  const endpoint = await prisma.webhookEndpoint.create({
    data: { userId: req.user.id, url, events: events.join(','), encryptedSecret: encryptWebhookSecret(secret) },
  });
  await appendSecurityAudit(prisma, {
    actorUserId: req.user.id,
    actorRole: req.user.role,
    action: 'public_api.webhook_created',
    targetType: 'webhook_endpoint',
    targetId: endpoint.id,
    requestId: req.publicApiRequestId,
    ip: req.ip,
    metadata: { eventCount: events.length },
  });
  res.status(201).json({ id: endpoint.id, url, events, secret, active: true });
});

router.delete('/webhook-endpoints/:id', accessTokenAuth, apiKeyRateLimit, tenantRateLimit, requireScope('api:webhooks'), async (req: any, res) => {
  const endpoint = await prisma.webhookEndpoint.findFirst({ where: { id: req.params.id, userId: req.user.id } });
  if (!endpoint) return res.status(404).json({ error: 'WEBHOOK_ENDPOINT_NOT_FOUND' });
  await prisma.webhookEndpoint.update({ where: { id: endpoint.id }, data: { isActive: false } });
  res.status(204).end();
});

export default router;
