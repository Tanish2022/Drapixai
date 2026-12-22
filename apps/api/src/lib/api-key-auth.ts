import bcrypt from 'bcryptjs';
import { runDatabaseTransaction } from './database-transaction';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { PrismaClient, Prisma, ApiKey, User } from '@prisma/client';
import { ADMIN_MFA_SCOPE, ADMIN_SESSION_IDLE_TIMEOUT_MS, ADMIN_SESSION_KEY_MAX_AGE_MS } from './admin-mfa';
import { hasCurrentAccountTerms, TERMS_PENDING_SCOPE } from './account-terms';

const MODERN_API_KEY_PREFIX = 'dpx_';
const LEGACY_API_KEY_PATTERN = /^[a-f0-9]{32}$/i;
const STOREFRONT_TOKEN_PREFIX = 'dpxst_';
const GENERIC_STOREFRONT_TOKEN_PREFIX = 'dpxsf_';
const DASHBOARD_PREVIEW_TOKEN_PREFIX = 'dpxpv_';
const PUBLIC_API_TOKEN_PREFIX = 'dpxapi_';

export type ApiKeyKind = 'dashboard' | 'manual' | 'shopify';
export type StorefrontCredentialContext = {
  channel: 'web' | 'mobile' | 'api';
  allowedDomain: string | null;
  appId: string | null;
  productIds: string[];
  purpose: 'tryon';
  environment?: 'live' | 'sandbox';
  scopes?: string[];
};

export const getApiEnvironment = (): 'live' | 'sandbox' =>
  (process.env.DRAPIXAI_API_ENVIRONMENT || (process.env.NODE_ENV === 'production' ? 'live' : 'sandbox')) === 'live'
    ? 'live'
    : 'sandbox';

export const isStorefrontProductAllowed = (
  context: StorefrontCredentialContext | null | undefined,
  productId: unknown,
) => !context || context.productIds.includes(String(productId || '').trim());

export const generateApiKey = () => `${MODERN_API_KEY_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;

export const hashApiKey = (apiKey: string) =>
  crypto.createHash('sha256').update(apiKey, 'utf8').digest('hex');

const isAdminSessionKey = (key: ApiKey) =>
  key.kind === 'dashboard' && key.scopes.split(',').includes(ADMIN_MFA_SCOPE);

const adminSessionFreshness = (now: Date): Prisma.ApiKeyWhereInput => ({
  AND: [
    { createdAt: { gt: new Date(now.getTime() - ADMIN_SESSION_KEY_MAX_AGE_MS) } },
    { OR: [
      { lastUsedAt: { gt: new Date(now.getTime() - ADMIN_SESSION_IDLE_TIMEOUT_MS) } },
      { lastUsedAt: null, createdAt: { gt: new Date(now.getTime() - ADMIN_SESSION_IDLE_TIMEOUT_MS) } },
    ] },
  ],
});

const recordKeyActivity = async (prisma: PrismaClient, key: ApiKey) => {
  if (!isAdminSessionKey(key)) {
    await prisma.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } });
    return key;
  }
  const now = new Date();
  const result = await prisma.apiKey.updateMany({
    where: {
      id: key.id, kind: 'dashboard', scopes: key.scopes, isActive: true, revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      ...adminSessionFreshness(now),
    },
    data: { lastUsedAt: now },
  });
  return result.count === 1 ? { ...key, lastUsedAt: now } : null;
};

export type PasswordCredentialSnapshot = Pick<User, 'id' | 'email' | 'passwordHash' | 'authVersion' | 'role' | 'emailVerifiedAt'>;
export const passwordCredentialWhere = (snapshot: PasswordCredentialSnapshot): Prisma.UserWhereUniqueInput => ({
  id: snapshot.id, email: snapshot.email, passwordHash: snapshot.passwordHash,
  authVersion: snapshot.authVersion, role: snapshot.role, emailVerifiedAt: snapshot.emailVerifiedAt,
});

export const applyVerifiedPassword = (
  prisma: Pick<PrismaClient, 'user'>,
  snapshot: PasswordCredentialSnapshot,
  passwordHash = snapshot.passwordHash,
  advanceVersion = false,
) => prisma.user.update({
  where: passwordCredentialWhere(snapshot),
  data: { passwordHash, ...(advanceVersion ? { authVersion: { increment: 1 } } : {}) },
});

export const issueApiKeyForUser = async (
  prisma: PrismaClient,
  userId: number,
  options: {
    kind?: ApiKeyKind;
    label?: string;
    domainWhitelist?: string;
    deactivateExisting?: boolean;
    expiresAt?: Date | null;
    scopes?: string[];
    passwordProof?: { snapshot: PasswordCredentialSnapshot; upgradedHash?: string };
    expectedAuthVersion?: number;
  } = {},
) => {
  const kind = options.kind || 'dashboard';
  const defaultExpiry = kind === 'dashboard' ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) : null;
  const defaultScopes = kind === 'dashboard'
    ? ['dashboard']
    : kind === 'shopify'
      ? ['shopify:storefront']
      : ['storefront:tryon', 'api:token:issue', 'api:tryon', 'api:usage', 'api:webhooks'];
  const apiKey = generateApiKey();
  const keyHash = hashApiKey(apiKey);

  // Lock the merchant before rotating keys, in the same order as store saves.
  // A session may inherit the saved domain, never ownership or extra scopes.
  if (options.passwordProof && options.passwordProof.snapshot.id !== userId) {
    throw new Error('PASSWORD_PROOF_USER_MISMATCH');
  }
  if (options.passwordProof && options.expectedAuthVersion !== undefined &&
      options.passwordProof.snapshot.authVersion !== options.expectedAuthVersion) {
    throw new Error('PASSWORD_PROOF_VERSION_MISMATCH');
  }
  await runDatabaseTransaction(prisma, async tx => {
    const owner = await tx.user.update({
      where: {
        ...(options.passwordProof ? passwordCredentialWhere(options.passwordProof.snapshot) : { id: userId }),
        ...(options.expectedAuthVersion !== undefined ? { authVersion: options.expectedAuthVersion } : {}),
      },
      data: options.passwordProof?.upgradedHash
        ? { passwordHash: options.passwordProof.upgradedHash }
        : { authVersion: { increment: 0 } },
      select: { storeDomain: true, verifiedStoreDomain: true },
    });
    if (options.deactivateExisting !== false) {
      await tx.apiKey.updateMany({
        where: { userId, kind, isActive: true, fundingMode: null },
        data: { isActive: false, revokedAt: new Date() },
      });
    }
    const savedDomain = kind === 'dashboard' ? owner.storeDomain || owner.verifiedStoreDomain : null;
    await tx.apiKey.create({
      data: {
        userId,
        keyHash,
        kind,
        label: options.label || null,
        domainWhitelist: options.domainWhitelist || savedDomain || '*',
        scopes: (options.scopes || defaultScopes).join(','),
        expiresAt: options.expiresAt === undefined ? defaultExpiry : options.expiresAt,
      },
    });
  });

  return apiKey;
};

const getStorefrontTokenSecret = () => {
  const secret = (process.env.DRAPIXAI_STOREFRONT_TOKEN_SECRET || '').trim();
  if (secret.length < 32) throw new Error('STOREFRONT_TOKEN_SECRET_NOT_CONFIGURED');
  return secret;
};

const getStorefrontVerificationSecrets = () => {
  const current = getStorefrontTokenSecret();
  const previous = (process.env.DRAPIXAI_STOREFRONT_TOKEN_PREVIOUS_SECRETS || '')
    .split(',')
    .map((secret) => secret.trim())
    .filter((secret) => secret.length >= 32);
  return [...new Set([current, ...previous])];
};

const verifyBoundedJwt = (token: string, secret: string, options: jwt.VerifyOptions, maxAgeSeconds: number) => {
  const claims = jwt.verify(token, secret, { ...options, maxAge: maxAgeSeconds }) as jwt.JwtPayload;
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp)
    || claims.iat! > now + 30 || claims.exp! <= claims.iat! || claims.exp! - claims.iat! > maxAgeSeconds) {
    throw new Error('TOKEN_LIFETIME_INVALID');
  }
  return claims;
};

const verifyStorefrontJwt = (token: string, options: jwt.VerifyOptions) => {
  for (const secret of getStorefrontVerificationSecrets()) {
    try {
      return verifyBoundedJwt(token, secret, options, options.audience === 'drapixai-public-api' ? 900 : 300);
    } catch {
      // Continue through the bounded rotation key ring.
    }
  }
  throw new Error('STOREFRONT_TOKEN_INVALID');
};

const getDashboardPreviewTokenSecret = () => {
  const secret = (process.env.JWT_SECRET || '').trim();
  if (secret.length < 32) throw new Error('DASHBOARD_PREVIEW_TOKEN_SECRET_NOT_CONFIGURED');
  return secret;
};

export const issueDashboardPreviewToken = (input: {
  apiKeyId: number;
  userId: number;
  allowedDomain: string;
}) => `${DASHBOARD_PREVIEW_TOKEN_PREFIX}${jwt.sign(
  {
    kind: 'dashboard-preview',
    apiKeyId: input.apiKeyId,
    userId: input.userId,
    allowedDomain: input.allowedDomain.toLowerCase(),
  },
  getDashboardPreviewTokenSecret(),
  { algorithm: 'HS256', audience: 'drapixai-sdk-preview', issuer: 'drapixai-api', expiresIn: '15m' },
)}`;

export const issueStorefrontToken = (input: {
  apiKeyId: number;
  userId: number;
  shopDomain: string;
  allowedDomain: string;
  productIds: string[];
}) => `${STOREFRONT_TOKEN_PREFIX}${jwt.sign(
  {
    kind: 'shopify-storefront',
    apiKeyId: input.apiKeyId,
    userId: input.userId,
    shopDomain: input.shopDomain,
    allowedDomain: input.allowedDomain,
    productIds: input.productIds,
    purpose: 'tryon',
  },
  getStorefrontTokenSecret(),
  { algorithm: 'HS256', audience: 'drapixai-storefront', issuer: 'drapixai-api', expiresIn: '5m' },
)}`;

export const issueGenericStorefrontToken = (input: {
  apiKeyId: number;
  userId: number;
  channel: 'web' | 'mobile';
  allowedDomain?: string | null;
  appId?: string | null;
  productIds: string[];
}) => `${GENERIC_STOREFRONT_TOKEN_PREFIX}${jwt.sign(
  {
    kind: 'generic-storefront',
    apiKeyId: input.apiKeyId,
    userId: input.userId,
    channel: input.channel,
    allowedDomain: input.allowedDomain || null,
    appId: input.appId || null,
    productIds: input.productIds,
    purpose: 'tryon',
    jti: crypto.randomUUID(),
  },
  getStorefrontTokenSecret(),
  { algorithm: 'HS256', audience: 'drapixai-storefront', issuer: 'drapixai-api', expiresIn: '5m' },
)}`;

export const issuePublicApiToken = (input: {
  apiKeyId: number;
  userId: number;
  scopes: string[];
  productIds: string[];
  environment: 'live' | 'sandbox';
}) => `${PUBLIC_API_TOKEN_PREFIX}${jwt.sign(
  {
    kind: 'public-api',
    apiKeyId: input.apiKeyId,
    userId: input.userId,
    scopes: input.scopes,
    productIds: input.productIds,
    environment: input.environment,
    purpose: 'tryon',
    jti: crypto.randomUUID(),
  },
  getStorefrontTokenSecret(),
  { algorithm: 'HS256', audience: 'drapixai-public-api', issuer: 'drapixai-api', expiresIn: '15m' },
)}`;

const parseScopedProductIds = (value: unknown, allowEmpty = false) => {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0) || value.length > 50) return null;
  const productIds = value.map((item) => typeof item === 'string' ? item.trim() : '');
  if (productIds.some((item) => !item || item.length > 160)) return null;
  return [...new Set(productIds)];
};

const resolveStorefrontToken = async (prisma: PrismaClient, credential: string) => {
  if (!credential.startsWith(STOREFRONT_TOKEN_PREFIX)) return null;
  try {
    const claims = verifyStorefrontJwt(
      credential.slice(STOREFRONT_TOKEN_PREFIX.length),
      { algorithms: ['HS256'], audience: 'drapixai-storefront', issuer: 'drapixai-api' },
    );
    const productIds = parseScopedProductIds(claims.productIds);
    if (
      claims.kind !== 'shopify-storefront'
      || !Number.isInteger(claims.apiKeyId)
      || !Number.isInteger(claims.userId)
      || typeof claims.allowedDomain !== 'string'
      || !claims.allowedDomain.trim()
      || claims.purpose !== 'tryon'
      || !productIds
    ) {
      return null;
    }
    const apiKey = await prisma.apiKey.findFirst({
      where: {
        id: Number(claims.apiKeyId),
        userId: Number(claims.userId),
        kind: 'shopify',
        shopifyInstallation: { status: 'active', uninstalledAt: null, userId: Number(claims.userId) },
        domainWhitelist: claims.allowedDomain.trim().toLowerCase(),
        isActive: true,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
    });
    return apiKey && await hasCurrentAccountTerms(prisma, apiKey.userId) ? {
      apiKey,
      context: {
        channel: 'web' as const,
        allowedDomain: claims.allowedDomain.trim().toLowerCase(),
        appId: null,
        productIds,
        purpose: 'tryon' as const,
      },
    } : null;
  } catch {
    return null;
  }
};

const resolveGenericStorefrontToken = async (prisma: PrismaClient, credential: string) => {
  if (!credential.startsWith(GENERIC_STOREFRONT_TOKEN_PREFIX)) return null;
  try {
    const claims = verifyStorefrontJwt(
      credential.slice(GENERIC_STOREFRONT_TOKEN_PREFIX.length),
      { algorithms: ['HS256'], audience: 'drapixai-storefront', issuer: 'drapixai-api' },
    );
    const productIds = parseScopedProductIds(claims.productIds);
    const channel = claims.channel === 'web' || claims.channel === 'mobile' ? claims.channel : null;
    const allowedDomain = typeof claims.allowedDomain === 'string' ? claims.allowedDomain.trim().toLowerCase() : null;
    const appId = typeof claims.appId === 'string' ? claims.appId.trim() : null;
    if (
      claims.kind !== 'generic-storefront'
      || !Number.isInteger(claims.apiKeyId)
      || !Number.isInteger(claims.userId)
      || claims.purpose !== 'tryon'
      || !channel
      || !productIds
      || (channel === 'web' && !allowedDomain)
      || (channel === 'mobile' && !appId)
    ) {
      return null;
    }
    const apiKey = await prisma.apiKey.findFirst({
      where: {
        id: Number(claims.apiKeyId),
        userId: Number(claims.userId),
        kind: 'manual',
        isActive: true,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
    });
    return apiKey && await hasCurrentAccountTerms(prisma, apiKey.userId) ? {
      apiKey,
      context: {
        channel,
        allowedDomain: channel === 'web' ? allowedDomain : null,
        appId: channel === 'mobile' ? appId : null,
        productIds,
        purpose: 'tryon' as const,
      },
    } : null;
  } catch {
    return null;
  }
};

const resolveDashboardPreviewToken = async (prisma: PrismaClient, credential: string) => {
  if (!credential.startsWith(DASHBOARD_PREVIEW_TOKEN_PREFIX)) return null;
  try {
    const claims = verifyBoundedJwt(
      credential.slice(DASHBOARD_PREVIEW_TOKEN_PREFIX.length),
      getDashboardPreviewTokenSecret(),
      { algorithms: ['HS256'], audience: 'drapixai-sdk-preview', issuer: 'drapixai-api' },
      900,
    ) as jwt.JwtPayload;
    if (
      claims.kind !== 'dashboard-preview'
      || !Number.isInteger(claims.apiKeyId)
      || !Number.isInteger(claims.userId)
      || typeof claims.allowedDomain !== 'string'
      || !claims.allowedDomain.trim()
    ) {
      return null;
    }
    const apiKey = await prisma.apiKey.findFirst({
      where: {
        id: Number(claims.apiKeyId),
        userId: Number(claims.userId),
        kind: 'dashboard',
        isActive: true,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
    });
    if (!apiKey || apiKey.scopes.split(',').includes(TERMS_PENDING_SCOPE) || !await hasCurrentAccountTerms(prisma, apiKey.userId)) return null;
    // Preview traffic must neither revive nor extend an operator session.
    if (isAdminSessionKey(apiKey)) {
      const fresh = await prisma.apiKey.findFirst({ where: {
        id: apiKey.id, kind: 'dashboard', scopes: apiKey.scopes, isActive: true, revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        ...adminSessionFreshness(new Date()),
      } });
      if (!fresh) return null;
    }
    return { ...apiKey, domainWhitelist: claims.allowedDomain.trim().toLowerCase() };
  } catch {
    return null;
  }
};

export const resolvePublicApiToken = async (prisma: PrismaClient, credential: string) => {
  if (!credential.startsWith(PUBLIC_API_TOKEN_PREFIX)) return null;
  try {
    const claims = verifyStorefrontJwt(
      credential.slice(PUBLIC_API_TOKEN_PREFIX.length),
      { algorithms: ['HS256'], audience: 'drapixai-public-api', issuer: 'drapixai-api' },
    );
    const productIds = parseScopedProductIds(claims.productIds, true);
    const scopes = Array.isArray(claims.scopes)
      ? claims.scopes.filter((scope): scope is string => typeof scope === 'string')
      : [];
    const environment = claims.environment === 'live' || claims.environment === 'sandbox'
      ? claims.environment
      : null;
    if (
      claims.kind !== 'public-api'
      || !Number.isInteger(claims.apiKeyId)
      || !Number.isInteger(claims.userId)
      || claims.purpose !== 'tryon'
      || !productIds
      || !environment
      || environment !== getApiEnvironment()
      || scopes.length === 0
    ) return null;

    const apiKey = await prisma.apiKey.findFirst({
      where: {
        id: Number(claims.apiKeyId),
        userId: Number(claims.userId),
        kind: 'manual',
        isActive: true,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
    });
    if (!apiKey || !await hasCurrentAccountTerms(prisma, apiKey.userId)) return null;
    const keyScopes = new Set(String(apiKey.scopes || '').split(',').filter(Boolean));
    if (scopes.some((scope) => !keyScopes.has(scope))) return null;
    return {
      apiKey,
      scopes,
      context: {
        channel: 'api' as const,
        allowedDomain: null,
        appId: null,
        productIds,
        purpose: 'tryon' as const,
        environment,
        scopes,
      },
    };
  } catch {
    return null;
  }
};

const legacyApiKeyLookupEnabled = () =>
  process.env.NODE_ENV !== 'production' || process.env.DRAPIXAI_ALLOW_LEGACY_API_KEYS === '1';

export const resolveActiveApiKey = async (
  prisma: PrismaClient, rawApiKey: string | undefined,
  options: { allowUnacceptedTerms?: boolean } = {},
) => {
  const apiKey = String(rawApiKey || '').replace(/^Bearer\s+/i, '').trim();
  if (!apiKey) {
    return null;
  }

  const directMatch = await prisma.apiKey.findUnique({
    where: { keyHash: hashApiKey(apiKey) },
  });
  if (
    directMatch?.isActive
    && !directMatch.revokedAt
    && (!directMatch.expiresAt || directMatch.expiresAt > new Date())
  ) {
    if (!options.allowUnacceptedTerms && (directMatch.scopes.split(',').includes(TERMS_PENDING_SCOPE)
      || !await hasCurrentAccountTerms(prisma, directMatch.userId))) return null;
    return recordKeyActivity(prisma, directMatch);
  }

  if (!legacyApiKeyLookupEnabled() || !LEGACY_API_KEY_PATTERN.test(apiKey)) {
    return null;
  }

  const keys = await prisma.apiKey.findMany({
    where: {
      isActive: true,
      revokedAt: null,
      keyHash: { startsWith: '$2' },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
  });
  for (const key of keys) {
    if (await bcrypt.compare(apiKey, key.keyHash)) {
      if (!options.allowUnacceptedTerms && (key.scopes.split(',').includes(TERMS_PENDING_SCOPE)
        || !await hasCurrentAccountTerms(prisma, key.userId))) return null;
      return recordKeyActivity(prisma, key);
    }
  }

  return null;
};

// Promote only the already authenticated dashboard credential, in the same
// transaction as acceptance. Rechecking its snapshot makes revocation win; the
// browser/OAuth token never receives a replacement API key.
export const promoteTermsDashboardKey = async (tx: Pick<Prisma.TransactionClient, 'apiKey'>, key: ApiKey) => {
  if (key.kind !== 'dashboard') throw new Error('DASHBOARD_CREDENTIAL_REQUIRED');
  const pending = key.scopes.split(',').includes(TERMS_PENDING_SCOPE);
  const now = new Date();
  return tx.apiKey.update({
    where: {
      id: key.id, userId: key.userId, keyHash: key.keyHash, kind: 'dashboard', scopes: key.scopes,
      isActive: true, revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      ...(isAdminSessionKey(key) ? { AND: [adminSessionFreshness(now)] } : {}),
    },
    data: {
      lastUsedAt: now,
      ...(pending ? {
        scopes: ['dashboard', ...(isAdminSessionKey(key) ? [ADMIN_MFA_SCOPE] : [])].join(','),
        expiresAt: isAdminSessionKey(key) ? key.expiresAt : new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
      } : {}),
    },
  });
};

export const resolveSdkApiKey = async (prisma: PrismaClient, rawApiKey: string | undefined) => {
  const credential = String(rawApiKey || '').replace(/^Bearer\s+/i, '').trim();
  if (!credential) return null;

  const dashboardPreviewKey = await resolveDashboardPreviewToken(prisma, credential);
  if (dashboardPreviewKey) {
    return { apiKey: dashboardPreviewKey, dashboardPreview: true, storefront: null };
  }

  const storefrontCredential = await resolveStorefrontToken(prisma, credential)
    || await resolveGenericStorefrontToken(prisma, credential)
    || await resolvePublicApiToken(prisma, credential);
  if (storefrontCredential) {
    await prisma.apiKey.update({
      where: { id: storefrontCredential.apiKey.id },
      data: { lastUsedAt: new Date() },
    });
    return {
      apiKey: storefrontCredential.apiKey,
      dashboardPreview: false,
      storefront: storefrontCredential.context as StorefrontCredentialContext,
    };
  }

  const apiKey = await resolveActiveApiKey(prisma, credential);
  return apiKey ? { apiKey, dashboardPreview: false, storefront: null } : null;
};
