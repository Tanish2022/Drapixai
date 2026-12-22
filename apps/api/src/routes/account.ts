import { Router, type Request, type Response, type RequestHandler } from 'express';
import crypto from 'crypto';
import { prisma } from '../lib/prisma';
import { createRateLimitMiddleware } from '../lib/rate-limit';
import { resolveActiveApiKey, applyVerifiedPassword, passwordCredentialWhere } from '../lib/api-key-auth';
import { requireDashboardProxy, hasDashboardProxyToken } from '../lib/dashboard-proxy-auth';
import { requiresAdminMfa } from '../lib/admin-mfa';
import { beginMerchantMfa, confirmMerchantSetup, consumeMerchantFactor, merchantMfaConfigured } from '../lib/merchant-mfa';
import { appendSecurityAuditInTransaction } from '../lib/audit-log';
import { runDatabaseTransaction } from '../lib/database-transaction';
import { queueFeedImport } from '../services/catalog-feed-worker';
import { matchesOwnershipTag, mayLinkStore, storeHost } from '../lib/store-ownership';
import { lockBillingAccount } from '../lib/billing-lock';
import { Prisma } from '@prisma/client';
import { safeFetchText } from '../lib/remote-fetch';
import { consumeVerificationCode, issueVerificationCode, normalizeEmail } from '../lib/verification';
import { sendOtpEmail } from '../services/emailer';
import { validatePasswordStrength } from '../lib/security';
import { hashPassword, verifyPassword, isPasswordHashBusy } from '../lib/password-hash';
import { hasPermission } from '../lib/authorization';

const router = Router();
const windowMs = 15 * 60 * 1000;
const untrustedLimit = createRateLimitMiddleware(20, windowMs);
const invalidSessionLimit = createRateLimitMiddleware(20, windowMs, req => 'account:invalid:' + req.ip);
const accountLimits = { read: 120, store: 20, security: 20, profile: 20 } as const;
type AccountAction = keyof typeof accountLimits;

const generateVerificationToken = () => `drapix_${crypto.randomBytes(18).toString('base64url')}`;
const normalizeDomainInput = storeHost;
const allowInsecureStoreVerification = () =>
  process.env.NODE_ENV !== 'production' && process.env.DRAPIXAI_ALLOW_INSECURE_STORE_VERIFICATION === '1';

const normalizeFeedUrl = (value: string) => {
  const parsed = new URL(value.trim());
  if (parsed.protocol !== 'https:') {
    throw new Error('FEED_URL_HTTPS_REQUIRED');
  }
  if (parsed.username || parsed.password) {
    throw new Error('FEED_URL_CREDENTIALS_NOT_ALLOWED');
  }
  return parsed.toString();
};

const buildVerificationMetaTag = (token: string) =>
  `<meta name="drapixai-domain-verification" content="${token}" />`;

const normalizeStoreSettingsError = (error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  if (message === 'FEED_URL_HTTPS_REQUIRED' || message === 'FEED_URL_CREDENTIALS_NOT_ALLOWED') {
    return message;
  }
  return 'INVALID_STORE_SETTINGS';
};

const normalizeVerificationFailure = (error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('timeout') || message.includes('aborted')) return 'STORE_VERIFICATION_TIMEOUT';
  if (message.includes('redirect')) return 'STORE_VERIFICATION_REDIRECT_BLOCKED';
  if (message.includes('protocol')) return 'STORE_VERIFICATION_PROTOCOL_BLOCKED';
  return 'STORE_VERIFICATION_REQUEST_FAILED';
};

// Keep direct requests under the original IP cap, including missing or forged proxy proof.
router.use((req, res, next) => {
  if (hasDashboardProxyToken(req)) return next();
  return untrustedLimit(req, res, next);
});
router.use(requireDashboardProxy);

const resolveUser = async (authorizationHeader: string | undefined, dashboardOnly = true) => {
  const activeKey = await resolveActiveApiKey(prisma, authorizationHeader);
  if (!activeKey || (dashboardOnly && activeKey.kind !== 'dashboard')) {
    return null;
  }

  const user = await prisma.user.findUnique({ where: { id: activeKey.userId } });
  if (!user) {
    return null;
  }
  if (!hasPermission(user.role, 'tenant:manage')) {
    return null;
  }

  return { activeKey, user };
};

type Account = NonNullable<Awaited<ReturnType<typeof resolveUser>>>;

// Bound aggregate proxy traffic before database work. Charge the inner limit
// to the validated account across all its sessions, never to a supplied ID.
function accountAction(
  group: AccountAction,
  handle: (req: Request, res: Response, account: Account) => Promise<unknown>,
  dashboardOnly = true,
): RequestHandler[] {
  const gateway = createRateLimitMiddleware(accountLimits[group] * 10, windowMs,
    req => 'account:gateway:' + group + ':' + req.ip);
  const authenticated: RequestHandler = async (req, res, next) => {
    const account = await resolveUser(req.headers.authorization, dashboardOnly);
    if (!account) {
      return invalidSessionLimit(req, res, err => {
        if (err) return next(err);
        res.status(401).json({ error: req.path.startsWith('/security') ? 'DASHBOARD_KEY_REQUIRED' : 'INVALID_API_KEY' });
      });
    }
    const limit = createRateLimitMiddleware(accountLimits[group], windowMs,
      () => 'account:merchant:' + group + ':' + account.user.id);
    return limit(req, res, err => {
      if (err) return next(err);
      return handle(req, res, account).catch(next);
    });
  };
  return [gateway, authenticated];
}

router.use('/security', (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
router.get('/security', ...accountAction('read', async (req, res, auth) => {
  const manualKey = await prisma.apiKey.findFirst({ where: { userId: auth.user.id, kind: 'manual', isActive: true,
    revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    orderBy: { createdAt: 'desc' }, select: { createdAt: true, lastUsedAt: true, expiresAt: true } });
  res.json({ enabled: auth.user.merchantMfaEnabled, available: merchantMfaConfigured(),
    operator: requiresAdminMfa(auth.user.email, auth.user.role), manualKey });
}));

router.post('/security/authenticator/:action', ...accountAction('security', async (req, res, auth) => {
  const { user } = auth;
  if (requiresAdminMfa(user.email, user.role)) return res.status(403).json({ error: 'OPERATOR_MFA_MANAGED_SEPARATELY' });
  const action = req.params.action;
  if (typeof action !== 'string' || !['setup','confirm','disable'].includes(action)) return res.sendStatus(404);
  if (user.merchantMfaEnabled !== (action === 'disable')) return res.status(409).json({ error: 'MFA_STATE_CHANGED' });
  if (action !== 'disable' && !merchantMfaConfigured()) return res.status(503).json({ error: 'MERCHANT_MFA_UNAVAILABLE' });
  if (!(await verifyPassword(req.body?.password, user.passwordHash)).matches) return res.status(403).json({ error: 'CURRENT_PASSWORD_INCORRECT' });
  if (action === 'setup') return res.json(beginMerchantMfa(user));
  const factor = action === 'confirm' ? confirmMerchantSetup(user, req.body?.ticket, req.body?.code) : null;
  if (action === 'confirm' && !factor) return res.status(403).json({ error: 'MFA_REQUIRED_OR_INVALID' });
  const changed = await runDatabaseTransaction(prisma, async db => {
    if (!factor && !await consumeMerchantFactor(db, user, req.body?.code)) return false;
    await db.user.update({ where: { ...passwordCredentialWhere(user), merchantMfaEnabled: user.merchantMfaEnabled },
      data: { merchantMfaEnabled: Boolean(factor), authVersion: { increment: 1 } } });
    if (factor) await db.merchantAuthenticator.create({ data: { userId: user.id, ...factor } });
    else await db.merchantAuthenticator.delete({ where: { userId: user.id } });
    await db.apiKey.updateMany({ where: { userId: user.id, kind: 'dashboard', isActive: true },
      data: { isActive: false, revokedAt: new Date() } });
    await appendSecurityAuditInTransaction(db, { actorUserId: user.id, actorRole: user.role,
      action: factor ? 'auth.merchant_mfa.enabled' : 'auth.merchant_mfa.disabled', ip: req.ip });
    return true;
  });
  if (!changed) return res.status(403).json({ error: 'MFA_REQUIRED_OR_INVALID' });
  return res.json({ enabled: Boolean(factor), signInRequired: true });
}));

router.get('/profile', ...accountAction('read', async (req, res, resolved) => {
  const { user, activeKey } = resolved;
  if (activeKey.kind !== 'dashboard') return res.status(403).json({ error: 'DASHBOARD_CREDENTIAL_REQUIRED' });
  const verified = Boolean(user.storeVerifiedAt && user.verifiedStoreDomain === activeKey.domainWhitelist);
  const shop = await prisma.shopifyInstallation.findFirst({
    where: { userId: user.id, status: 'active', uninstalledAt: null },
    orderBy: { id: 'asc' }, select: { shopDomain: true }
  });
  return res.json({
    customerId: user.customerId,
    email: user.email,
    emailVerifiedAt: user.emailVerifiedAt?.toISOString() || null,
    companyName: user.companyName || '',
    mobileNumber: user.mobileNumber || '',
    themePreference: user.themePreference || 'light',
    storeConnected: verified || Boolean(shop),
    connectedShopifyDomain: shop?.shopDomain ?? null,
    storeVerified: verified,
    domain: activeKey.domainWhitelist,
    storeVerificationToken: user.storeVerificationToken || null,
    storeVerificationMetaTag: user.storeVerificationToken ? buildVerificationMetaTag(user.storeVerificationToken) : null,
    storeVerifiedAt: verified ? user.storeVerifiedAt!.toISOString() : null,
    catalogSyncSource: user.catalogSyncSource || 'manual',
    catalogFeedUrl: user.catalogFeedUrl || '',
    catalogLastSyncedAt: user.catalogLastSyncedAt?.toISOString() || null,
    catalogLastSyncStatus: user.catalogLastSyncStatus || null,
  });
}, false));

router.post('/profile', ...accountAction('profile', async (req, res, resolved) => {
  const { companyName, mobileNumber, themePreference } = req.body || {};
  const nextTheme = String(themePreference || '').trim().toLowerCase();
  if (nextTheme && !['dark', 'light'].includes(nextTheme)) {
    return res.status(400).json({ error: 'INVALID_THEME_PREFERENCE' });
  }

  const user = await prisma.user.update({
    where: { id: resolved.user.id },
    data: {
      companyName: typeof companyName === 'string' ? companyName.trim() : resolved.user.companyName,
      mobileNumber: typeof mobileNumber === 'string' ? mobileNumber.trim() || null : resolved.user.mobileNumber,
      themePreference: nextTheme || resolved.user.themePreference || 'light',
    },
  });

  return res.json({
    ok: true,
    companyName: user.companyName || '',
    mobileNumber: user.mobileNumber || '',
    themePreference: user.themePreference || 'light',
  });
}));

router.post('/password', ...accountAction('security', async (req, res, resolved) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'CURRENT_AND_NEW_PASSWORD_REQUIRED' });
  }
  const passwordError = validatePasswordStrength(newPassword);
  if (passwordError) return res.status(400).json({ error: passwordError });

  try {
    const verified = await verifyPassword(currentPassword, resolved.user.passwordHash);
    if (!verified.matches) {
      return res.status(400).json({ error: 'CURRENT_PASSWORD_INCORRECT' });
    }

    const nextPasswordHash = await hashPassword(newPassword);
    const revokedAt = new Date();
    await prisma.$transaction([
      applyVerifiedPassword(prisma, resolved.user, nextPasswordHash, true),
      prisma.apiKey.updateMany({
        where: { userId: resolved.user.id, isActive: true },
        data: { isActive: false, revokedAt },
      }),
      prisma.verificationCode.updateMany({ where: { userId: resolved.user.id, consumedAt: null }, data: { consumedAt: revokedAt } }),
    ]);

    return res.json({ ok: true, sessionsRevoked: true });
  } catch (error) {
    if (isPasswordHashBusy(error)) {
      res.setHeader('Retry-After', '1');
      return res.status(503).json({ error: 'AUTHENTICATION_BUSY' });
    }
    if ((error as { code?: string })?.code === 'P2025') return res.status(400).json({ error: 'CURRENT_PASSWORD_INCORRECT' });
    return res.status(500).json({ error: 'PASSWORD_CHANGE_FAILED' });
  }
}));

router.post('/email/request-change', ...accountAction('security', async (req, res, resolved) => {
  const { newEmail } = req.body || {};
  if (!newEmail) {
    return res.status(400).json({ error: 'NEW_EMAIL_REQUIRED' });
  }

  const normalizedNewEmail = normalizeEmail(String(newEmail));
  if (normalizedNewEmail === resolved.user.email) {
    return res.status(400).json({ error: 'EMAIL_ALREADY_IN_USE_BY_ACCOUNT' });
  }

  const existing = await prisma.user.findUnique({ where: { email: normalizedNewEmail } });
  if (existing) {
    return res.status(400).json({ error: 'EMAIL_ALREADY_REGISTERED' });
  }

  const [currentEmailCode, newEmailCode] = await Promise.all([
    issueVerificationCode(prisma, {
      userId: resolved.user.id,
      email: resolved.user.email,
      purpose: 'email_change_current',
    }),
    issueVerificationCode(prisma, {
      userId: resolved.user.id,
      email: normalizedNewEmail,
      purpose: 'email_change_new',
    }),
  ]);

  const deliveries = await Promise.all([
    sendOtpEmail(resolved.user.email, currentEmailCode.code, 'email_change_current', resolved.user.id),
    sendOtpEmail(normalizedNewEmail, newEmailCode.code, 'email_change_new', resolved.user.id),
  ]);
  if (deliveries.some(delivery => !delivery.sent
    && !(delivery.skipped && process.env.NODE_ENV !== 'production' && !process.env.SMTP_HOST))) {
    return res.status(503).json({ error: 'EMAIL_DELIVERY_UNAVAILABLE' });
  }

  return res.json({
    ok: true,
    debugCurrentEmailOtp: !process.env.SMTP_HOST && process.env.NODE_ENV !== 'production' ? currentEmailCode.code : undefined,
    debugNewEmailOtp: !process.env.SMTP_HOST && process.env.NODE_ENV !== 'production' ? newEmailCode.code : undefined,
  });
}));

router.post('/email/verify-change', ...accountAction('security', async (req, res, resolved) => {
  const { newEmail, currentEmailOtp, newEmailOtp } = req.body || {};
  if (!newEmail || !currentEmailOtp || !newEmailOtp) {
    return res.status(400).json({ error: 'EMAIL_AND_BOTH_OTPS_REQUIRED' });
  }

  const normalizedNewEmail = normalizeEmail(String(newEmail));
  if (normalizedNewEmail === resolved.user.email) {
    return res.status(400).json({ error: 'EMAIL_ALREADY_IN_USE_BY_ACCOUNT' });
  }

  const existing = await prisma.user.findUnique({ where: { email: normalizedNewEmail } });
  if (existing) {
    return res.status(400).json({ error: 'EMAIL_ALREADY_REGISTERED' });
  }

  const currentEmailVerified = await consumeVerificationCode(prisma, {
    userId: resolved.user.id,
    email: resolved.user.email,
    purpose: 'email_change_current',
    code: String(currentEmailOtp),
  });
  if (!currentEmailVerified) {
    return res.status(400).json({ error: 'INVALID_CURRENT_EMAIL_OTP' });
  }

  const newEmailVerified = await consumeVerificationCode(prisma, {
    userId: resolved.user.id,
    email: normalizedNewEmail,
    purpose: 'email_change_new',
    code: String(newEmailOtp),
  });
  if (!newEmailVerified) {
    return res.status(400).json({ error: 'INVALID_NEW_EMAIL_OTP' });
  }

  const revokedAt = new Date();
  const [user] = await prisma.$transaction([
    prisma.user.update({
      where: { id: resolved.user.id },
      data: {
        email: normalizedNewEmail,
        emailVerifiedAt: revokedAt,
        authVersion: { increment: 1 },
      },
    }),
    prisma.apiKey.updateMany({
      where: { userId: resolved.user.id, isActive: true },
      data: { isActive: false, revokedAt },
    }),
  ]);

  return res.json({ ok: true, email: user.email, sessionsRevoked: true });
}));

router.post('/store', ...accountAction('store', async (req, res, resolved) => {
  const { domain, syncSource, feedUrl } = req.body || {};
  const normalizedSyncSource = String(syncSource || 'manual').trim().toLowerCase();
  if (!['manual', 'feed_url', 'shopify', 'woocommerce'].includes(normalizedSyncSource)) {
    return res.status(400).json({ error: 'INVALID_SYNC_SOURCE' });
  }
  if (normalizedSyncSource === 'feed_url' && !String(feedUrl || '').trim()) {
    return res.status(400).json({ error: 'FEED_URL_REQUIRED' });
  }

  let normalizedDomain = resolved.activeKey.domainWhitelist;
  let normalizedFeedUrl: string | null = null;
  try {
    normalizedDomain = String(domain || '').trim() ? normalizeDomainInput(String(domain)) : resolved.activeKey.domainWhitelist;
    normalizedFeedUrl = normalizedSyncSource === 'feed_url' ? normalizeFeedUrl(String(feedUrl || '')) : null;
  } catch (error) {
    return res.status(400).json({ error: normalizeStoreSettingsError(error) });
  }
  const domainChanged = normalizedDomain !== resolved.activeKey.domainWhitelist;
  const nextToken = domainChanged || !resolved.user.storeVerificationToken ? generateVerificationToken() : resolved.user.storeVerificationToken;
  const [user, activeKey] = await prisma.$transaction([
    prisma.user.update({
      where: { id: resolved.user.id, storeVerificationToken: resolved.user.storeVerificationToken },
      data: {
        storeDomain: normalizedDomain === '*' ? null : normalizedDomain,
        storeVerificationToken: nextToken, ...(domainChanged && { storeVerifiedAt: null, verifiedStoreDomain: null }),
        catalogSyncSource: normalizedSyncSource, catalogFeedUrl: normalizedFeedUrl,
        ...(normalizedFeedUrl !== resolved.user.catalogFeedUrl && { catalogLastSyncStatus: null }),
      },
    }),
    prisma.apiKey.update({
      where: { id: resolved.activeKey.id, isActive: true, domainWhitelist: resolved.activeKey.domainWhitelist },
      data: { domainWhitelist: normalizedDomain || '*' },
    }),
    prisma.apiKey.updateMany({
      where: { userId: resolved.user.id, kind: 'manual', isActive: true },
      data: { domainWhitelist: normalizedDomain || '*' },
    }),
  ]);

  return res.json({
    ok: true,
    domain: activeKey.domainWhitelist,
    storeVerificationToken: user.storeVerificationToken,
    storeVerificationMetaTag: buildVerificationMetaTag(user.storeVerificationToken || nextToken),
    storeVerified: Boolean(user.storeVerifiedAt && user.verifiedStoreDomain === activeKey.domainWhitelist),
    storeVerifiedAt: user.verifiedStoreDomain === activeKey.domainWhitelist ? user.storeVerifiedAt?.toISOString() ?? null : null,
    catalogSyncSource: user.catalogSyncSource || 'manual',
    catalogFeedUrl: user.catalogFeedUrl || '',
  });
}));

router.post('/store/verify', ...accountAction('store', async (req, res, resolved) => {
  let domain: string;
  try { domain = storeHost(resolved.activeKey.domainWhitelist); }
  catch { return res.status(400).json({ error: 'STORE_DOMAIN_NOT_CONFIGURED' }); }
  const token = resolved.user.storeVerificationToken;
  if (!domain || domain === '*' || !token) {
    return res.status(400).json({ error: 'STORE_DOMAIN_NOT_CONFIGURED' });
  }

  const allowInsecureVerification = allowInsecureStoreVerification();
  const allowedVerificationProtocols = allowInsecureVerification ? ['https:', 'http:'] : ['https:'];
  const urlsToCheck = allowInsecureVerification ? [`https://${domain}`, `http://${domain}`] : [`https://${domain}`];
  let matched = false;
  let lastError = '';
  for (const url of urlsToCheck) {
    try {
      const { response, text: html } = await safeFetchText(url, {
        allowedProtocols: allowedVerificationProtocols,
        maxBytes: 512 * 1024,
        timeoutMs: 8000,
      });
      if (!response.ok) {
        lastError = `Unable to fetch ${url}`;
        continue;
      }
      if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'text/html'
        && matchesOwnershipTag(html, token)) {
        matched = true;
        break;
      }
      lastError = 'Verification meta tag was not found on the homepage.';
    } catch (error) {
      lastError = normalizeVerificationFailure(error);
    }
  }

  if (!matched) {
    return res.status(400).json({
      error: 'STORE_VERIFICATION_FAILED',
      reason: lastError || (allowInsecureVerification ? 'STORE_VERIFICATION_FAILED' : 'STORE_VERIFICATION_HTTPS_FAILED'),
    });
  }

  const verifiedAt = new Date();
  try {
    const failure = await runDatabaseTransaction(prisma, async db => {
      await lockBillingAccount(db, resolved.user.id);
      if (!await mayLinkStore(db, resolved.user.id, [domain])) return 'TRIAL_STORE_LOCKED';
      const saved = await db.user.updateMany({
        where: { id: resolved.user.id, storeVerificationToken: token,
          apiKeys: { some: { id: resolved.activeKey.id, isActive: true, domainWhitelist: domain } } },
        data: { storeVerifiedAt: verifiedAt, verifiedStoreDomain: domain },
      });
      return saved.count ? null : 'STORE_SETTINGS_CHANGED';
    });
    if (failure) return res.status(409).json({ error: failure });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return res.status(409).json({ error: 'STORE_ALREADY_LINKED' });
    }
    throw error;
  }
  return res.json({ ok: true, storeVerified: true, storeVerifiedAt: verifiedAt.toISOString() });
}));

router.post('/store/resync', ...accountAction('store', async (req, res, resolved) => {
  const feedUrl = String(resolved.user.catalogFeedUrl || '').trim();
  if (!feedUrl) {
    return res.status(400).json({ error: 'FEED_URL_REQUIRED' });
  }

  await queueFeedImport(prisma, resolved.user.id, feedUrl);
  return res.status(202).json({ ok: true, status: 'queued' });
}));

export default router;
