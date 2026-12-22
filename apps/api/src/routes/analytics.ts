import { isTryOnIntakeEnabled } from '../lib/tryon-intake';
import { ENABLE_LOWER_BODY, LOWER_BODY_ALLOWED_CATEGORIES } from '../lib/garment-access';
import { storeHost } from '../lib/store-ownership';
import { createPublicKey, publicEncrypt, randomBytes } from 'node:crypto';
import { remainingDeliveries } from '../lib/subscription-credits';
import { Router } from 'express';
import { getAccountAccessContext } from '../lib/metered-api';
import { prisma } from '../lib/prisma';
import { consumeMerchantFactor } from '../lib/merchant-mfa';
import { createRateLimitMiddleware } from '../lib/rate-limit';
import { runDatabaseTransaction } from '../lib/database-transaction';
import { lockAccountUsage } from '../lib/usage';
import { wallet, validLimit, postpaidBlocked, keyBudgets } from '../lib/developer-spend';
import { generateApiKey, hashApiKey, getApiEnvironment, issueApiKeyForUser, issueDashboardPreviewToken, resolveActiveApiKey } from '../lib/api-key-auth';
import { requireDashboardProxy } from '../lib/dashboard-proxy-auth';
import { getPlanName } from '../lib/plans';
import { getTryOnConfidenceBadge, normalizeWarnings } from '../lib/tryon-quality';
import { getCatalogCounts } from '../lib/catalog-counts';
import { getUserDailyUsage, getUserQuotaUsage } from '../lib/usage';

const router = Router();
const analyticsRateLimit = createRateLimitMiddleware(120, 15 * 60 * 1000);

router.use(analyticsRateLimit);
router.use(requireDashboardProxy);

const resolveAnalyticsKey = async (authorizationHeader: string | undefined, res: any) => {
  const activeKey = await resolveActiveApiKey(prisma, authorizationHeader);
  if (!activeKey) {
    res.status(401).json({ error: 'INVALID_API_KEY' });
    return null;
  }
  if (activeKey.kind !== 'dashboard') {
    res.status(403).json({ error: 'DASHBOARD_CREDENTIAL_REQUIRED' });
    return null;
  }
  return activeKey;
};

router.get('/identity', async (req, res) => {
  const key = await resolveAnalyticsKey(req.headers.authorization, res);
  if (!key) return;
  const identity = await prisma.user.findUnique({
    where: { id: key.userId }, select: { companyName: true, email: true },
  });
  if (!identity) return res.status(401).json({ error: 'INVALID_API_KEY' });
  return res.set('Cache-Control', 'no-store').json(identity);
});

router.get('/summary', async (req, res) => {
  const validKey = await resolveAnalyticsKey(req.headers.authorization, res);
  if (!validKey) return;
  if (validKey.kind !== 'dashboard') return res.status(403).json({ error: 'DASHBOARD_CREDENTIAL_REQUIRED' });
  
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 13));
  // Start the repeatable-read quota snapshot with the independent reporting reads.
  const [
    { used: rendersUsed, reserved: quotaReserved, purchasedCredits = 0, nextCreditExpiry },
    user, daily, recentRenders, recentTryOnResults,
    { uploadedGarmentCount, cacheReadyGarmentCount, discoveredProductCount,
      suggestedMatchCount, confirmedMatchCount, approvedTryOnResultCount, deliveredSetupResults },
  ] = await Promise.all([
    getUserQuotaUsage(prisma, validKey.userId, now),
    prisma.user.findUnique({
      where: { id: validKey.userId },
      select: {
        planType: true, subscriptionStatus: true, subscriptionProvider: true, subscriptionQuality: true,
        subscriptionCurrentPeriodEndsAt: true, trialExpiresAt: true, customerId: true,
        email: true, companyName: true, selectedPlan: true,
        subscriptionPlan: true, storeVerifiedAt: true, verifiedStoreDomain: true, catalogSyncSource: true,
        shopifyInstallations: { where: { status: 'active', uninstalledAt: null }, orderBy: { id: 'asc' },
          take: 1, select: { shopDomain: true, linkedAt: true } },
        catalogFeedUrl: true, catalogLastSyncedAt: true, catalogLastSyncStatus: true,
      },
    }),
    getUserDailyUsage(prisma, validKey.userId, start),
    prisma.render.findMany({
      where: { apiKey: { userId: validKey.userId } }, orderBy: { createdAt: 'desc' }, take: 8,
      select: { id: true, status: true, productId: true, error: true, outputUrl: true, createdAt: true },
    }),
    prisma.tryOnResult.findMany({
      where: { userId: validKey.userId }, orderBy: { createdAt: 'desc' }, take: 50,
      select: { warnings: true, latencyMs: true, qualityScore: true, timingJson: true },
    }),
    getCatalogCounts(prisma, validKey.userId),
  ]);

  const warningFreeTryOnCount = recentTryOnResults.filter((result) => normalizeWarnings(result.warnings).length === 0).length;
  const averageLatencyMs = recentTryOnResults.length
    ? Math.round(recentTryOnResults.reduce((sum, result) => sum + (result.latencyMs || 0), 0) / recentTryOnResults.length)
    : null;
  const averageQualityScore = recentTryOnResults.length
    ? Number((recentTryOnResults.reduce((sum, result) => sum + (result.qualityScore || 0), 0) / recentTryOnResults.length).toFixed(3))
    : null;
  const excellentTryOnCount = recentTryOnResults.filter((result) => getTryOnConfidenceBadge({
    qualityScore: result.qualityScore,
    latencyMs: result.latencyMs,
    warnings: normalizeWarnings(result.warnings),
    timingJson: result.timingJson as Record<string, unknown> | null,
  }) === 'Excellent').length;

  const plan = getAccountAccessContext({
    subscriptionQuality: user?.subscriptionQuality,
    planType: user?.planType,
    subscriptionStatus: user?.subscriptionStatus,
    subscriptionProvider: user?.subscriptionProvider,
    subscriptionCurrentPeriodEndsAt: user?.subscriptionCurrentPeriodEndsAt,
    trialExpiresAt: user?.trialExpiresAt,
  });
  const shop = user?.shopifyInstallations[0];
  const normalizedDomain = (validKey.domainWhitelist || '').trim();
  const customVerified = Boolean(user?.storeVerifiedAt && user.verifiedStoreDomain === normalizedDomain);
  const verifiedAt = customVerified ? user?.storeVerifiedAt : shop?.linkedAt;
  
  res.json({
    planType: plan.normalizedPlan,
    planName: plan.planName,
    rendersUsed,
    quotaReserved,
    quota: plan.quota,
    productPreparationEnabled: isTryOnIntakeEnabled(),
    enabledBottoms: ENABLE_LOWER_BODY ? Array.from(LOWER_BODY_ALLOWED_CATEGORIES) : [],
    purchasedCredits, nextCreditExpiry,
    quotaRemaining: Math.max(0, plan.quota - rendersUsed - quotaReserved) + remainingDeliveries(purchasedCredits, plan.quality),
    customerId: user?.customerId ?? null,
    email: user?.email || null,
    companyName: user?.companyName || null,
    selectedPlan: user?.selectedPlan || null,
    selectedPlanName: user?.selectedPlan ? getPlanName(user.selectedPlan) : null,
    subscriptionPlan: user?.subscriptionPlan || null,
    subscriptionQuality: plan.quality,
    subscriptionPlanName: user?.subscriptionPlan ? getPlanName(user.subscriptionPlan) : null,
    subscriptionStatus: user?.subscriptionStatus || null,
    subscriptionProvider: user?.subscriptionProvider || null,
    planAccessActive: plan.active,
    planBlockedReason: plan.blockedReason,
    subscriptionCurrentPeriodEndsAt: user?.subscriptionCurrentPeriodEndsAt
      ? user.subscriptionCurrentPeriodEndsAt.toISOString()
      : null,
    domain: customVerified ? normalizedDomain : shop?.shopDomain ?? normalizedDomain,
    connectedShopifyDomain: shop?.shopDomain ?? null,
    storeConnected: customVerified || Boolean(shop),
    storeVerified: customVerified || Boolean(shop),
    storeVerifiedAt: verifiedAt?.toISOString() ?? null,
    deliveredSetupResults,
    catalogSyncSource: user?.catalogSyncSource || 'manual',
    catalogFeedUrl: user?.catalogFeedUrl || '',
    catalogLastSyncedAt: user?.catalogLastSyncedAt ? user.catalogLastSyncedAt.toISOString() : null,
    catalogLastSyncStatus: user?.catalogLastSyncStatus || null,
    uploadedGarmentCount,
    cacheReadyGarmentCount,
    discoveredProductCount,
    suggestedMatchCount,
    confirmedMatchCount,
    approvedTryOnResultCount,
    warningFreeTryOnCount,
    excellentTryOnCount,
    averageLatencyMs,
    averageQualityScore,
    dailyUsage: daily.map(d => ({ date: d.date.toISOString().slice(0, 10), count: d.count })),
    recentRenders: recentRenders.map((render) => ({
      id: render.id,
      status: render.status,
      productId: render.productId,
      error: render.error,
      outputUrl: render.outputUrl,
      createdAt: render.createdAt.toISOString(),
    })),
    trialEndsAt: user?.trialExpiresAt ? user.trialExpiresAt.toISOString() : null,
    trialDaysLeft: plan.trialDaysLeft
  });
});

router.post('/domain', async (req, res) => {
  let domain: string;
  try {
    if (typeof req.body?.domain !== 'string' || req.body.domain.length > 253) throw new Error();
    domain = storeHost(req.body.domain);
    if (!domain || domain === '*') throw new Error();
  } catch {
    return res.status(400).json({ error: 'INVALID_DOMAIN' });
  }
  const validKey = await resolveAnalyticsKey(req.headers.authorization, res);
  if (!validKey) return;
  if (validKey.domainWhitelist === domain) return res.json({ success: true, domain });
  if (validKey.domainWhitelist !== '*') return res.status(403).json({ error: 'Domain already set', domain: validKey.domainWhitelist });

  await prisma.$transaction([
    prisma.user.update({ where: { id: validKey.userId }, data: {
      storeDomain: domain, storeVerifiedAt: null, verifiedStoreDomain: null, storeVerificationToken: 'drapix_' + randomBytes(18).toString('base64url'),
    } }),
    prisma.apiKey.update({ where: { id: validKey.id, domainWhitelist: '*', isActive: true }, data: { domainWhitelist: domain } }),
    prisma.apiKey.updateMany({ where: { userId: validKey.userId, kind: 'manual', isActive: true }, data: { domainWhitelist: domain } }),
  ]);
  res.json({ success: true, domain });
});

router.get('/emails', async (req, res) => {
  const validKey = await resolveAnalyticsKey(req.headers.authorization, res);
  if (!validKey) return;

  const logs = await prisma.emailLog.findMany({
    where: { userId: validKey.userId },
    orderBy: { createdAt: 'desc' },
    take: 20
  });

  res.json({ logs });
});

router.get('/api-key/status', async (req, res) => {
  const validKey = await resolveAnalyticsKey(req.headers.authorization, res);
  if (!validKey) return;

  const storefrontKey = await prisma.apiKey.findFirst({
    where: { userId: validKey.userId, kind: 'manual', fundingMode: null, isActive: true },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      label: true,
      domainWhitelist: true,
      createdAt: true,
    },
  });

  res.json({
    exists: Boolean(storefrontKey),
    key: storefrontKey
      ? {
          ...storefrontKey,
          createdAt: storefrontKey.createdAt.toISOString(),
        }
      : null,
  });
});

router.post('/sdk-preview-token', async (req, res) => {
  const validKey = await resolveAnalyticsKey(req.headers.authorization, res);
  if (!validKey) return;
  if (validKey.kind !== 'dashboard') {
    return res.status(403).json({ error: 'DASHBOARD_KEY_REQUIRED' });
  }

  let allowedDomain: string;
  try {
    allowedDomain = new URL(process.env.DRAPIXAI_WEB_BASE_URL || 'http://localhost:3000').hostname.toLowerCase();
  } catch {
    return res.status(500).json({ error: 'DASHBOARD_PREVIEW_ORIGIN_NOT_CONFIGURED' });
  }

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    token: issueDashboardPreviewToken({
      apiKeyId: validKey.id,
      userId: validKey.userId,
      allowedDomain,
    }),
    expiresInSeconds: 900,
  });
});

// A funded key is separate from the storefront key. Never rotate all of an
// account's developer keys when replacing a storefront credential.
router.get('/developer-keys', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const auth = await resolveAnalyticsKey(req.headers.authorization, res);
  if (!auth) return;
  const userId = auth.userId;
  const snapshot = await runDatabaseTransaction(prisma, async tx => {
    await lockAccountUsage(tx, userId);
    const now = new Date();
    const keys = await keyBudgets(tx,userId,now);
    const account = await tx.developerAccount.findUnique({where:{userId}});
    const suspended = Boolean(account?.closedAt || account?.fundingBlockedAt);
    const postpaidStatus = suspended ? 'FUNDING_SUSPENDED' : await postpaidBlocked(tx,userId,now);
    return { currency: account?.currency ?? 'INR', keys, wallet: await wallet(tx, userId), suspended, postpaidStatus };
  });
  return res.json(snapshot);
});

router.post(['/api-key/rotate', '/api-key/revoke', '/developer-keys/create', '/developer-keys/limit', '/developer-keys/revoke'], async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const validKey = await resolveAnalyticsKey(req.headers.authorization, res);
  if (!validKey) return;

  const owner = await prisma.user.findUniqueOrThrow({ where: { id: validKey.userId } });
  const action = req.path.toLowerCase().replace(/\/$/, '');
  const developer = action.startsWith('/developer-keys/');
  const creating = action.endsWith('/create');
  if (developer && (owner.planType !== 'api_metered' || !owner.merchantMfaEnabled)) {
    return res.status(403).json({ error: 'METERED_ACCOUNT_AND_MFA_REQUIRED' });
  }
  const { monthlyLimitMinor, fundingMode, quality, keyId } = req.body ?? {};
  if (developer && !creating && fundingMode !== undefined) {
    return res.status(409).json({ error: 'NEW_KEY_REQUIRED' });
  }
  if (developer && ((!creating && !Number.isSafeInteger(keyId)) ||
      (!action.endsWith('/revoke') && !validLimit(monthlyLimitMinor)) ||
      (creating && (!['prepaid','postpaid'].includes(fundingMode) || quality !== 'standard')))) {
    return res.status(400).json({ error: 'INVALID_KEY_TERMS' });
  }
  let recipient;
  if (creating || action.endsWith('/rotate')) {
    if (!owner.merchantMfaEnabled && getApiEnvironment() === 'live') return res.status(403).json({ error: 'MFA_REQUIRED' });
    const pem = req.body?.publicKey;
    try {
      if (typeof pem !== 'string' || pem.length > 2048 || !/^-----BEGIN PUBLIC KEY-----[\r\n]+[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\s*$/.test(pem)) throw new Error();
      recipient = createPublicKey(pem);
      if (recipient.asymmetricKeyType !== 'rsa' || ![3072, 4096].includes(recipient.asymmetricKeyDetails?.modulusLength || 0)) throw new Error();
      // Verify OAEP support before consuming a factor or replacing the active key.
      publicEncrypt({ key: recipient, oaepHash: 'sha256' }, Buffer.alloc(64));
    } catch {
      return res.status(400).json({ error: 'VALID_RSA_PUBLIC_KEY_REQUIRED' });
    }
  }
  if (!await consumeMerchantFactor(prisma, owner, req.body?.mfaCode)) {
    return res.status(403).json({ error: 'MFA_REQUIRED_OR_INVALID' });
  }
  if (developer) {
    const userId = owner.id;
    const change = await runDatabaseTransaction(prisma, async tx => {
      await lockAccountUsage(tx, userId);
      const active = await tx.user.findFirst({ where: {
        id: userId, authVersion: owner.authVersion, merchantMfaEnabled: true, planType: 'api_metered',
      } });
      if (!active) return { error: 'ACCOUNT_CHANGED' };
      if (!creating) {
        const updated = await tx.apiKey.updateMany({
          where: { id: keyId, userId, kind: 'manual', fundingMode: { not: null }, isActive: true },
          data: action.endsWith('/revoke') ? { isActive: false, revokedAt: new Date() } : { monthlyLimitMinor },
        });
        return updated.count ? { ok: true } : { error: 'KEY_NOT_FOUND' };
      }
      if (await tx.apiKey.count({ where: { userId, kind: 'manual', isActive: true, revokedAt:null,
        OR:[{expiresAt:null},{expiresAt:{gt:new Date()}}] } }) >= 10) return { error: 'KEY_LIMIT' };
      if (fundingMode === 'postpaid') {
        const blocked = await postpaidBlocked(tx, userId, new Date());
        if (blocked) return { error: blocked };
      }
      // Existing INR accounts may predate enrollment snapshots.
      const funding = await tx.developerAccount.findUnique({ where:{ userId } });
      if (funding?.closedAt || funding?.fundingBlockedAt) return {error:'FUNDING_SUSPENDED'};
      if (!funding) {
        await tx.$executeRaw`INSERT INTO "DeveloperAccount" ("userId") VALUES (${userId}) ON CONFLICT ("userId") DO NOTHING`;
      }
      const secret = generateApiKey();
      const encryptedKey = publicEncrypt({ key: recipient!, oaepHash: 'sha256' }, Buffer.from(secret)).toString('base64');
      const key = await tx.apiKey.create({ data: { userId, keyHash: hashApiKey(secret), kind: 'manual',
        domainWhitelist: 'server.invalid', scopes: 'api:token:issue,api:tryon,api:usage', serviceQuality: quality, fundingMode, monthlyLimitMinor },
        select: { id: true } });
      return { id: key.id, encryptedKey };
    });
    return res.status('error' in change ? 409 : 200).json(change);
  }
  if (recipient && owner.planType === 'api_metered') {
    return res.status(409).json({ error: 'USE_FUNDED_KEY' });
  }
  if (!recipient) {
    await prisma.apiKey.updateMany({ where: { userId: owner.id, kind: 'manual', fundingMode: null, isActive: true },
      data: { isActive: false, revokedAt: new Date() } });
    return res.json({ ok: true });
  }
  const nextApiKey = await issueApiKeyForUser(prisma, validKey.userId, {
    expectedAuthVersion: owner.authVersion,
    kind: 'manual',
    label: 'Manual storefront',
    domainWhitelist: validKey.domainWhitelist,
  });
  const encryptedKey = publicEncrypt({ key: recipient, oaepHash: 'sha256' }, Buffer.from(nextApiKey)).toString('base64');
  res.json({ ok: true, encryptedKey, kind: 'manual' });
});

export default router;
