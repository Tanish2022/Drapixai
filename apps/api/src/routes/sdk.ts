import { ENABLE_LOWER_BODY, LOWER_BODY_ALLOWED_CATEGORIES, storefrontFamily } from '../lib/garment-access';
import { catalogFetchSize, catalogOrder, catalogPage, readCatalogCursor } from '../lib/catalog-page';
/**
 * SDK Routes for DrapixAI Virtual Try-On API
 */

import { Router } from 'express';
import { aiFetch, aiTransportFailure } from '../lib/ai-client';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { acquireTryOnSlot, queueEnabled, queueReference, pollQueue, cancelQueue } from '../lib/tryon-concurrency';
import { limitShopperBuffers, parseShopperUpload } from '../lib/shopper-upload';
import { dispatchTryOnWithUsage } from '../lib/tryon-dispatch';
import { aiRequestSignal } from '../lib/ai-request-signal';
import { bindTryOn, lookupTryOn, recoveryStatus } from '../lib/tryon-recovery';
import { PREVIEW_RETENTION_POLICY, previewService } from '../services/preview-recovery';
import { requireTryOnIntake } from '../lib/tryon-intake';
import { getExpectedCacheVersion, stockFashnReceipt, stockPreparationKey, stockSkuApproved } from '../lib/stock-fashn-receipt';
import { PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import sharp from 'sharp';
import { processWithWatermark } from '../services/watermark';
import { createStorageClient, getStorageEncryptionParams, STORAGE_BUCKET, STORAGE_LOCAL_FALLBACK_ALLOWED } from '../lib/storage';
import { createRateLimitMiddleware } from '../lib/rate-limit';
import {
  issueGenericStorefrontToken,
  isStorefrontProductAllowed,
  resolveActiveApiKey,
  resolveSdkApiKey,
  StorefrontCredentialContext,
} from '../lib/api-key-auth';
import { requireDashboardProxy } from '../lib/dashboard-proxy-auth';
import { catalogOnlyMessage, unsupportedGarmentNotice, type GarmentFamily } from '../lib/product-catalog';
import { CatalogSyncInputItem, catalogFamily, excludedGarment, normalizeCatalogItem, uploadRule } from '../lib/catalog-feed';
import {
  buildGarmentAssetId,
  clearConfirmedGarmentMatch,
  confirmGarmentMatch,
  humanizeIdentifier,
  recomputeGarmentMatchesForUser,
  resolveConfirmedGarmentForProduct,
  unavailableStorefrontProducts,
  upsertCatalogProductsForUser,
} from '../lib/catalog-matching';
import { getPlanAccessContext, inferenceQuality } from '../lib/plans';
import { remainingDeliveries } from '../lib/subscription-credits';
import { meteredEnabled } from '../lib/metered-api';
import {
  buildProductAccuracyReport,
  getTryOnConfidenceBadge,
  shouldAutoRejectTryOn,
} from '../lib/tryon-quality';
import {
  buildUploadPath,
  getUploadRoot,
  isAllowedImageFileContent,
  isAllowedImageUpload,
  detectImageMimeType,
  readLocalUploadFile,
  removeUploadedFile,
  sanitizePathSegment,
  sanitizeUpstreamError,
  formatLogError,
} from '../lib/security';
import { getUserQuotaUsage } from '../lib/usage';
import {
  QuotaTicket, reserveTryOnUsage, releaseUndispatchedUsage, TryOnAuthorizationChanged,
  releaseProvenNoResultUsage, commitTryOnResultUsage, deliveryDigest, confirmDelivery,
} from '../lib/quota-reservations';
import { hasPermission, ownsTenantResource } from '../lib/authorization';
import { appendSecurityAudit, appendSecurityAuditInTransaction } from '../lib/audit-log';
import { completePublicTryOn, PublicTryOnReceipt } from '../lib/public-tryon-completion';
import { validateMultipartFields } from '../lib/input-validation';
import {
  SHOPPER_MEDIA_RETENTION,
  SHOPPER_PRIVACY_POLICY_VERSION,
  SHOPPER_TRAINING_USE,
} from '../lib/privacy';

const router = Router();

router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Pragma', 'no-cache');
  next();
});
type GarmentPreprocessResponse = {
  cache_key: string;
  image_base64: string;
  did_process: boolean;
  reason: string;
  profile_key?: string;
  profile_label?: string;
  support_level?: string;
  warnings?: string[];
};

const parseJsonSafe = <T>(value: string): T | null => {
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
};

const getGarmentValidationCode = (raw: string) => {
  const parsed = parseJsonSafe<{ detail?: string; error?: string }>(raw);
  const detail = parsed?.detail || parsed?.error || raw;
  return detail.startsWith('GARMENT_INVALID:') ? detail.replace('GARMENT_INVALID:', '') : detail;
};

const getGarmentValidationMessage = (code: string) => {
  switch (code) {
    case 'LOW_RESOLUTION':
      return 'Use a higher-resolution garment image. Uploads should be at least 512x512.';
    case 'IMAGE_BLURRY':
      return 'The garment image is too blurry. Upload a sharper source image.';
    case 'SUBJECT_TOO_SMALL':
      return 'The garment is too small in frame. Upload one centered garment that fills more of the image.';
    case 'NO_BACKGROUND_REMOVAL':
      return 'The background is too dominant. Use a plain background or a transparent garment image.';
    case 'MODEL_WORN_GARMENT':
      return 'Upload a garment-only image. Photos with a person wearing the garment are rejected because they reduce try-on realism.';
    case 'GARMENT_TOO_LONG':
      return 'This garment is too long for the current upper-body launch scope. Use tops, shirts, blouses, or short kurtis with tighter framing.';
    case 'GARMENT_CATEGORY_UNSUPPORTED':
      return unsupportedGarmentNotice;
    case 'LOWER_BODY_NOT_ENABLED':
      return 'Lower-body try-on is not enabled for this environment yet.';
    default:
      return 'Garment upload failed validation. Use one isolated garment on a clean background.';
  }
};

// Initialize S3 client (MinIO)
const s3 = createStorageClient();
const BUCKET = STORAGE_BUCKET;
const SINGLE_DOMAIN_REQUIRED = true;
const ALLOW_SDK_DOMAIN_AUTO_BIND =
  process.env.NODE_ENV !== 'production' &&
  (process.env.DRAPIXAI_ALLOW_SDK_DOMAIN_AUTO_BIND || '0') === '1';
const MAX_UPLOAD_BYTES = Number(process.env.DRAPIXAI_MAX_UPLOAD_BYTES || 10 * 1024 * 1024);
const AI_SERVICE_TOKEN = process.env.DRAPIXAI_AI_SERVICE_TOKEN || '';
const LEGACY_ASYNC_RENDER_ENABLED = (process.env.DRAPIXAI_ENABLE_LEGACY_ASYNC_RENDER || '0') === '1';

const legacyRenderGone = (_req: any, res: any) => res.status(410).json({
  error: 'LEGACY_ASYNC_RENDER_DISABLED',
  message: 'Use POST /sdk/tryon for the supported Standard try-on flow.',
});

const requireLegacyAsyncRender = (req: any, res: any, next: any) => {
  if (!LEGACY_ASYNC_RENDER_ENABLED) return legacyRenderGone(req, res);
  next();
};

// Only authenticated dashboard garment imports need the bounded scratch mount.
// A callback keeps Multer from creating a directory when this module loads.
const garmentUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, done) => {
      const root = getUploadRoot();
      fs.mkdir(root, { recursive: true }, error => done(error, root));
    },
  }),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 20, fieldSize: 8 * 1024, fields: 20, parts: 40 },
  fileFilter: (_req, file, callback) => {
    callback(null, isAllowedImageUpload(file));
  }
});

const rejectInvalidMultipartFields = (req: any, res: any) => {
  const failure = validateMultipartFields(req.body);
  if (!failure) return false;
  const uploaded = Array.isArray(req.files)
    ? req.files
    : Object.values(req.files || {}).flat() as Express.Multer.File[];
  for (const file of [...uploaded, ...(req.file ? [req.file] : [])]) removeUploadedFile(file);
  res.status(400).json({ error: failure.code });
  return true;
};
const AI_URL = process.env.DRAPIXAI_AI_URL || 'http://localhost:8080';
const ADMIN_TOKEN = process.env.DRAPIXAI_ADMIN_TOKEN || '';
const TRYON_LATENCY_TARGET_MS = Number(process.env.DRAPIXAI_TARGET_TRYON_MS || 12000);
const AUTO_REJECT_BAD_RESULTS = (process.env.DRAPIXAI_AUTO_REJECT_BAD_RESULTS || '1') === '1';
const EXPECTED_GARMENT_CACHE_WIDTH = Number(process.env.DRAPIXAI_GARMENT_TARGET_WIDTH || 1024);
const EXPECTED_GARMENT_CACHE_HEIGHT = Number(process.env.DRAPIXAI_GARMENT_TARGET_HEIGHT || 1365);

const parseNumberHeader = (value: string | null): number | null => {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const parseWarningsHeader = (value: string | null): string[] => {
  if (!value) return [];
  return value.split(',').map((item) => item.trim()).filter(Boolean);
};

const normalizeGarmentType = (value: unknown) => {
  const normalized = String(value || 'upper').trim().toLowerCase().replace(/-/g, '_');
  if (normalized === 'upper' || normalized === 'upper_body') return 'upper';
  if (normalized === 'lower' || normalized === 'lower_body') return 'lower';
  return '';
};

// Only the stock worker's approved families may receive a cache identity.
const inventoryOnly = (family: GarmentFamily, key: string) =>
  family === 'one-piece' || (family === 'lower' && (!ENABLE_LOWER_BODY || !LOWER_BODY_ALLOWED_CATEGORIES.has(key)));

const unsupportedUpload = { error: 'GARMENT_CATEGORY_UNSUPPORTED', message: unsupportedGarmentNotice };

function unavailableFamily(value: unknown) {
  switch (catalogFamily(value)) {
    case 'lower': return { error: 'LOWER_BODY_NOT_ENABLED' };
    case 'one-piece': return { error: 'ONE_PIECE_NOT_ENABLED' };
    default: return { error: 'UNSUPPORTED_GARMENT_TYPE' };
  }
}

const resolveLowerCategory = (category: string | undefined | null, profile?: string | undefined | null) => {
  const haystack = `${category || ''} ${profile || ''}`.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const paddedHaystack = ` ${haystack.replace(/\s+/g, ' ').trim()} `;
  const aliases: Record<string, string[]> = {
    jeans: ['jeans', 'denim jeans', 'denim pants'],
    pants: ['pants', 'pant', 'chinos', 'slacks', 'bottoms'],
    trousers: ['trousers', 'trouser'],
    shorts: ['shorts', 'short', 'denim shorts'],
    skirt: ['skirt', 'mini skirt', 'pencil skirt', 'a line skirt'],
    leggings: ['leggings', 'legging', 'tights', 'yoga pants'],
    joggers: ['joggers', 'jogger', 'sweatpants', 'track pants'],
  };
  for (const [categoryKey, terms] of Object.entries(aliases)) {
    if (!LOWER_BODY_ALLOWED_CATEGORIES.has(categoryKey)) continue;
    if (terms.some((term) => paddedHaystack.includes(` ${term} `))) return categoryKey;
  }
  return undefined;
};

const isExpectedCacheKey = (cacheKey: string | undefined | null, garmentType = 'upper') => {
  const version = getExpectedCacheVersion(garmentType);
  return Boolean(cacheKey && cacheKey.startsWith(`${version}:`));
};

const getCacheImageInfo = async (cacheKey: string, garmentType = 'upper') => {
  const response = await aiFetch(`${AI_URL}/ai/garment/cache?cache_key=${encodeURIComponent(cacheKey)}`, {
    headers: getAiHeaders()
  });
  const width = Number(response.headers.get('x-drapixai-cache-width') || 0);
  const height = Number(response.headers.get('x-drapixai-cache-height') || 0);
  const version = response.headers.get('x-drapixai-cache-version') || '';
  return {
    ok: response.ok,
    width,
    height,
    version,
    matchesExpectedSize: width === EXPECTED_GARMENT_CACHE_WIDTH && height === EXPECTED_GARMENT_CACHE_HEIGHT,
    matchesExpectedVersion: isExpectedCacheKey(cacheKey, garmentType)
      && version === getExpectedCacheVersion(garmentType),
  };
};

const getAiHeaders = (headers: Record<string, string> = {}) => ({
  ...headers,
  ...(AI_SERVICE_TOKEN ? { 'x-drapixai-service-token': AI_SERVICE_TOKEN } : {}),
});

const getUserPlanContext = (user: {
  subscriptionQuality?: string | null;
  planType?: string | null;
  subscriptionStatus?: string | null;
  subscriptionProvider?: string | null;
  subscriptionCurrentPeriodEndsAt?: Date | null;
  trialExpiresAt?: Date | null;
}) => getPlanAccessContext({
  subscriptionQuality: user.subscriptionQuality,
  planType: user.planType,
  subscriptionStatus: user.subscriptionStatus,
  subscriptionProvider: user.subscriptionProvider,
  subscriptionCurrentPeriodEndsAt: user.subscriptionCurrentPeriodEndsAt,
  trialExpiresAt: user.trialExpiresAt,
});

const uploadOriginalGarment = async (
  userId: number,
  garmentId: string,
  filePath: string,
  mime: string
): Promise<string> => {
  const fileContent = fs.readFileSync(filePath);
  const fileExtension = path.extname(filePath) || '.png';
  const storageGarmentId = sanitizePathSegment(garmentId, 'garment');
  const key = `garments/originals/${userId}/${storageGarmentId}/${crypto.randomUUID()}${fileExtension}`;
  try {
    await s3.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: fileContent,
      ContentType: mime,
      ...getStorageEncryptionParams(),
    }));
    return `s3://${BUCKET}/${key}`;
  } catch (error) {
    if (!STORAGE_LOCAL_FALLBACK_ALLOWED) throw error;
    const localDir = buildUploadPath('garments', userId, storageGarmentId);
    fs.mkdirSync(localDir, { recursive: true });
    const localPath = path.join(localDir, `${crypto.randomUUID()}${fileExtension}`);
    fs.writeFileSync(localPath, fileContent);
    return `local:${localPath}`;
  }
};

// Unreleased families can be saved in the merchant's private catalog. Never
// replace an existing reviewed asset, mint a cache key or dispatch inference.
async function saveCatalogPhoto(userId: number, file: Express.Multer.File, garmentId: string,
  displayName: string, productName: string, garmentType: GarmentFamily, category: string, originalHash: string) {
  const present = await prisma.garment.findUnique({
    where: { userId_garmentId: { userId, garmentId } }, select: { id: true },
  });
  if (present) return { error: 'GARMENT_ID_IN_USE', message: 'Choose a new label for this photo.' };
  const originalUrl = await uploadOriginalGarment(userId, garmentId, file.path, file.mimetype);
  const item = { garmentId, displayName, garmentType, category, status: 'catalog_only', cacheKey: null };
  await prisma.garment.create({ data: { ...item, userId, originalHash, originalUrl, productName } });
  return { ...item, didProcess: false, supportLevel: 'catalog_only', message: catalogOnlyMessage };
}

const uploadThumbnail = async (
  userId: number,
  garmentId: string,
  imageBytes: Buffer
): Promise<string> => {
  const thumb = await sharp(imageBytes).resize(256, 256, { fit: 'contain', background: '#00000000' }).webp({ quality: 85 }).toBuffer();
  const storageGarmentId = sanitizePathSegment(garmentId, 'garment');
  const key = `garments/thumbs/${userId}/${storageGarmentId}/${crypto.randomUUID()}.webp`;
  try {
    await s3.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: thumb,
      ContentType: 'image/webp',
      ...getStorageEncryptionParams(),
    }));
    return `s3://${BUCKET}/${key}`;
  } catch (error) {
    if (!STORAGE_LOCAL_FALLBACK_ALLOWED) throw error;
    const localDir = buildUploadPath('garments', userId, storageGarmentId, 'thumbs');
    fs.mkdirSync(localDir, { recursive: true });
    const localPath = path.join(localDir, `${crypto.randomUUID()}.webp`);
    fs.writeFileSync(localPath, thumb);
    return `local:${localPath}`;
  }
};

const listGarmentsWithMatchState = async (userId: number, cursor: NonNullable<ReturnType<typeof readCatalogCursor>>) => {
  const rows = await prisma.garment.findMany({
    where: { userId, AND: [cursor], OR: [
      { originalUrl: { not: null } }, { cacheKey: { not: null } }, { thumbnailUrl: { not: null } },
    ] },
    orderBy: [...catalogOrder], take: catalogFetchSize,
    select: { id: true, garmentId: true, displayName: true, cacheKey: true, status: true,
      productName: true, category: true, garmentType: true, sourceImageUrl: true, updatedAt: true },
  });
  const { items: garments, nextCursor } = catalogPage(rows);
  const matches = await prisma.garmentMatch.findMany({
    where: { userId, garmentId: { in: garments.map(item => item.garmentId) } },
    select: { garmentId: true, status: true, suggestedProductId: true, confirmedProductId: true, confidence: true, matchReason: true },
  });
  const productIds = matches.flatMap(match => [match.suggestedProductId, match.confirmedProductId])
    .filter((id): id is string => !!id);
  const products = await prisma.catalogProduct.findMany({
    where: { userId, productId: { in: productIds } }, select: { productId: true, productName: true },
  });

  const matchByGarmentId = new Map(matches.map((match) => [match.garmentId, match]));
  const productById = new Map(products.map((product) => [product.productId, product]));

  const items = garments.map((garment) => {
    const match = matchByGarmentId.get(garment.garmentId);
    const suggestedProduct = match?.suggestedProductId ? productById.get(match.suggestedProductId) : null;
    const confirmedProduct = match?.confirmedProductId ? productById.get(match.confirmedProductId) : null;
    return {
      garmentId: garment.garmentId,
      displayName: garment.displayName,
      cacheKey: garment.cacheKey,
      status: garment.status === 'ready' && !stockSkuApproved(garment) ? 'missing' : garment.status,
      productName: garment.productName,
      category: garment.category,
      garmentType: garment.garmentType,
      sourceImageUrl: garment.sourceImageUrl,
      updatedAt: garment.updatedAt,
      matchStatus: match?.status || 'unmatched',
      suggestedProductId: match?.suggestedProductId || null,
      suggestedProductName: suggestedProduct?.productName || null,
      confirmedProductId: match?.confirmedProductId || null,
      confirmedProductName: confirmedProduct?.productName || null,
      matchConfidence: match?.confidence ?? null,
      matchReason: match?.matchReason || null,
    };
  });
  return { items, nextCursor };
};

/**
 * Authentication Middleware
 */
const authMiddleware = async (req: any, res: any, next: any) => {
  try {
    const resolvedCredential = await resolveSdkApiKey(prisma, req.headers.authorization);
    if (!resolvedCredential) {
      return res.status(401).json({ 
        error: 'Invalid API key',
        message: 'The provided API key is invalid or has been revoked'
      });
    }

    const validKey = resolvedCredential.apiKey;
    const validUser = await prisma.user.findUnique({ where: { id: validKey.userId } });
    if (!validUser) {
      return res.status(401).json({
        error: 'Invalid API key',
        message: 'The API key is not attached to an active DrapixAI account'
      });
    }

    req.apiKey = validKey;
    req.user = validUser;
    req.isDashboardPreview = resolvedCredential.dashboardPreview;
    req.storefrontContext = resolvedCredential.storefront;
    
    next();
  } catch (error) {
    console.error('Auth middleware error:', formatLogError(error));
    res.status(500).json({ error: 'Authentication failed' });
  }
};

const serverApiKeyMiddleware = async (req: any, res: any, next: any) => {
  try {
    const apiKey = await resolveActiveApiKey(prisma, req.headers.authorization);
    if (!apiKey || apiKey.kind !== 'manual' || !String(apiKey.scopes || '').split(',').includes('storefront:tryon')) {
      return res.status(401).json({
        error: 'SERVER_API_KEY_REQUIRED',
        message: 'Use an active server-side DrapixAI storefront key for this operation.',
      });
    }
    const user = await prisma.user.findUnique({ where: { id: apiKey.userId } });
    if (!user) return res.status(401).json({ error: 'SERVER_API_KEY_REQUIRED' });
    if (!hasPermission(user.role, 'tenant:manage')) {
      return res.status(403).json({ error: 'TENANT_MANAGER_REQUIRED' });
    }
    req.apiKey = apiKey;
    req.user = user;
    next();
  } catch (error) {
    console.error('Server API key middleware error:', formatLogError(error));
    res.status(500).json({ error: 'Authentication failed' });
  }
};

const getRequestDomain = (req: any): string | null => {
  const origin = req.headers.origin ?? req.headers.referer;
  if (origin && typeof origin === 'string') {
    try {
      const url = new URL(origin);
      if (url.username || url.password || (req.headers.origin != null && url.origin !== origin)) return null;
      if (process.env.NODE_ENV === 'production' && (url.protocol !== 'https:' || url.port)) return null;
      return url.hostname.toLowerCase();
    } catch {
      return null;
    }
  }
  if (process.env.NODE_ENV === 'production') return null;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (host && typeof host === 'string') {
    const candidate = host.split(',')[0].trim().split(':')[0].toLowerCase();
    if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(candidate)) {
      return candidate;
    }
  }
  return null;
};

const normalizeDomain = (domain: string) => domain.trim().toLowerCase();

const isDomainAllowed = (domainWhitelist: string, domain: string | null) => {
  if (!domain) return false;
  if (domainWhitelist === '*') return true;
  return normalizeDomain(domainWhitelist) === normalizeDomain(domain);
};

const enforceSingleDomain = async (apiKeyId: number, current: string | null, domainWhitelist: string) => {
  if (!current) return domainWhitelist;
  if (domainWhitelist === '*' && ALLOW_SDK_DOMAIN_AUTO_BIND) {
    const updated = await prisma.apiKey.update({
      where: { id: apiKeyId },
      data: { domainWhitelist: normalizeDomain(current) }
    });
    return updated.domainWhitelist;
  }
  return domainWhitelist;
};

const enforceSdkRequestDomain = async (req: any, res: any) => {
  const apiKey = req.apiKey;
  const storefront = req.storefrontContext as StorefrontCredentialContext | null;
  if (storefront?.channel === 'api') {
    req.sdkDomainWhitelist = 'server-to-server';
    return true;
  }
  if (storefront?.channel === 'mobile') {
    const requestAppId = String(req.headers['x-drapixai-app-id'] || '').trim();
    if (!requestAppId || requestAppId !== storefront.appId) {
      res.status(403).json({
        error: 'MOBILE_APP_NOT_ALLOWED',
        message: 'This shopper token is not authorized for the requesting mobile application.',
      });
      return false;
    }
    req.sdkDomainWhitelist = `mobile:${storefront.appId}`;
    return true;
  }
  const verifiedShopify = apiKey.kind === 'shopify' && storefront?.channel === 'web'
    && storefront.allowedDomain === apiKey.domainWhitelist;
  const verifiedCustom = req.user?.storeVerifiedAt && req.user.verifiedStoreDomain === apiKey.domainWhitelist
    && (!storefront || storefront.allowedDomain === apiKey.domainWhitelist);
  if (process.env.NODE_ENV === 'production' && !verifiedShopify && !verifiedCustom && !req.isDashboardPreview) {
    res.status(403).json({
      error: 'STOREFRONT_NOT_VERIFIED',
      message: 'Verify storefront ownership in the DrapixAI dashboard before enabling shopper try-on.'
    });
    return false;
  }
  const requestDomain = getRequestDomain(req);
  const finalWhitelist = storefront?.allowedDomain
    || await enforceSingleDomain(apiKey.id, requestDomain, apiKey.domainWhitelist);
  if (SINGLE_DOMAIN_REQUIRED && finalWhitelist === '*') {
    res.status(403).json({
      error: 'SDK_DOMAIN_NOT_CONFIGURED',
      message: 'Configure and verify the storefront domain in the DrapixAI dashboard before using this API key.'
    });
    return false;
  }
  if (SINGLE_DOMAIN_REQUIRED && !isDomainAllowed(finalWhitelist, requestDomain)) {
    res.status(403).json({
      error: 'Domain not allowed',
      message: `This API key is not authorized for domain: ${requestDomain || 'unknown'}`
    });
    return false;
  }
  req.sdkDomainWhitelist = finalWhitelist;
  return true;
};

const requireShopperCredential = (req: any, res: any) => {
  const storefront = req.storefrontContext as StorefrontCredentialContext | null;
  if (storefront?.channel === 'api' && !storefront.scopes?.includes('api:tryon')) {
    res.status(403).json({
      error: 'API_SCOPE_DENIED',
      message: 'This public API access token does not include api:tryon.',
    });
    return false;
  }
  if (process.env.NODE_ENV === 'production' && !req.storefrontContext && !req.isDashboardPreview) {
    res.status(403).json({
      error: 'SHORT_LIVED_STOREFRONT_TOKEN_REQUIRED',
      message: 'Shopper try-on requests require a short-lived, product-scoped DrapixAI token.',
    });
    return false;
  }
  return true;
};

const enforceStorefrontProductScope = (req: any, res: any, productId: unknown) => {
  const storefront = req.storefrontContext as StorefrontCredentialContext | null;
  if (!storefront) return true;
  const normalizedProductId = String(productId || '').trim();
  if (!normalizedProductId || !isStorefrontProductAllowed(storefront, normalizedProductId)) {
    res.status(403).json({
      error: 'TOKEN_PRODUCT_SCOPE_DENIED',
      message: 'This shopper token is not authorized for the requested product.',
    });
    return false;
  }
  return true;
};
router.use(createRateLimitMiddleware(600, 15 * 60 * 1000));

router.post('/queue', authMiddleware, requireTryOnIntake, async (req: any, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!queueEnabled()) return res.status(404).json({ error: 'QUEUE_OFF' });
  if (!requireShopperCredential(req, res) || !await enforceSdkRequestDomain(req, res) ||
      !enforceStorefrontProductScope(req, res, req.body?.productId)) return;
  const metered = req.storefrontContext?.channel === 'api' && req.user.planType === 'api_metered' && meteredEnabled();
  if (req.apiKey.deliveryPausedAt || (!metered && !getUserPlanContext(req.user).active)) {
    return res.status(403).json({ error: 'TRYON_UNAVAILABLE' });
  }
  const ref = queueReference(req.user.id, req.apiKey.id, req.body?.productId, req.body?.queueNonce);
  if (!ref) return res.status(400).json({ error: 'INVALID_QUEUE_REQUEST' });
  try {
    if (req.body.cancel === true) {
      await cancelQueue(req.user.id,ref);
      return res.sendStatus(204);
    }
    const state = await pollQueue(req.user.id, ref);
    if (!state) return res.status(429).json({ error: 'QUEUE_FULL' });
    return res.json(state);
  } catch (error) {
    if (error instanceof Error && error.message === 'QUEUE_CLOSED') return res.status(410).json({error:'QUEUE_CLOSED'});
    return res.status(503).json({ error: 'QUEUE_UNAVAILABLE' });
  }
});

const previewSession = (req: any) => {
  const session = req.headers['x-drapixai-preview-session'];
  return req.headers['x-drapixai-preview-consent'] === PREVIEW_RETENTION_POLICY
    && typeof session === 'string' && /^[a-f0-9]{64}$/.test(session) ? session : undefined;
};

router.post('/tryon-recovery', authMiddleware, async (req: any, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const productId = req.body?.productId;
  if (!requireShopperCredential(req, res) || !await enforceSdkRequestDomain(req, res)
      || !enforceStorefrontProductScope(req, res, productId)) return;
  const publicApi = res.locals.publicRecovery === true;
  const key = publicApi ? req.headers['idempotency-key'] : req.body?.queueNonce ?? req.headers['idempotency-key'];
  const row = await lookupTryOn(prisma, { userId: req.user.id, apiKeyId: req.apiKey.id, productId, publicApi },
    key, req.body?.reservationId);
  if (!row) return res.status(404).json({ error: 'TRYON_NOT_FOUND' });
  const status = recoveryStatus(row);
  const receipt = { reservationId: row.id, status, resultId: row.tryOnResultId };
  if (status === 'expired') return res.status(410).json(receipt);
  if (!row.tryOnResultId) {
    res.setHeader('Retry-After', '2');
    return res.status(202).json(receipt);
  }
  const session = previewSession(req), vault = previewService(req.app);
  if (session && vault && key) {
    const preview = await vault.read(row, session, async () =>
      Boolean(await prisma.tryOnResult.findFirst({ where: { id: row.tryOnResultId!, userId: row.userId,
        apiKeyId: row.apiKeyId, productId, requestId: row.requestId, status: 'generated' } })));
    if (!preview) return res.status(410).json(receipt);
    const mime = detectImageMimeType(preview.bytes);
    if (!mime) return res.status(410).json(receipt);
    res.setHeader('Content-Type', mime);
    res.setHeader('x-drapixai-tryon-result-id', String(row.tryOnResultId));
    res.setHeader('x-drapixai-delivery-nonce', preview.nonce);
    return res.send(preview.bytes);
  }
  return res.json(receipt);
});

router.post('/delivery', authMiddleware, async (req: any, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!requireShopperCredential(req, res) || !await enforceSdkRequestDomain(req, res)) return;
  const ok = await confirmDelivery(prisma, req.user.id, req.apiKey.id, req.body?.resultId,
    req.body?.proof, product => isStorefrontProductAllowed(req.storefrontContext, product));
  if (ok) await previewService(req.app)?.confirm(prisma, req.user.id, req.apiKey.id, req.body.resultId)
    .catch(() => console.error('PREVIEW_CONFIRMATION_UNAVAILABLE'));
  return ok ? res.status(204).end() : res.status(404).json({ error: 'DELIVERY_NOT_FOUND' });
});

/**
 * POST /sdk/storefront-token
 * Server-to-server token exchange. Permanent keys must never be exposed to shoppers.
 */
router.post('/storefront-token', serverApiKeyMiddleware, async (req: any, res: any) => {
  try {
    const apiKey = req.apiKey;
    const user = req.user;
    const channel = req.body?.channel === 'mobile' ? 'mobile' : req.body?.channel === 'web' ? 'web' : null;
    const requestedProductIds: unknown[] = Array.isArray(req.body?.productIds) ? req.body.productIds : [];
    const productIds: string[] = [...new Set<string>(
      requestedProductIds.map((value: unknown) => String(value || '').trim()),
    )];
    if (!channel || productIds.length === 0 || productIds.length > 50 || productIds.some((id) => !id || id.length > 160)) {
      return res.status(400).json({ error: 'INVALID_STOREFRONT_TOKEN_REQUEST' });
    }

    let allowedDomain: string | null = null;
    let appId: string | null = null;
    if (channel === 'web') {
      allowedDomain = String(apiKey.domainWhitelist || '').trim().toLowerCase();
      if (!user.storeVerifiedAt || user.verifiedStoreDomain !== allowedDomain || !allowedDomain || allowedDomain === '*') {
        return res.status(403).json({ error: 'STOREFRONT_NOT_VERIFIED' });
      }
    } else {
      appId = String(req.body?.appId || '').trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,127}$/.test(appId)) {
        return res.status(400).json({ error: 'INVALID_MOBILE_APP_ID' });
      }
    }

    const unavailableProducts = await unavailableStorefrontProducts(prisma, user.id, productIds);
    if (unavailableProducts.length > 0) {
      return res.status(409).json({
        error: 'PRODUCT_NOT_DRAPIXAI_READY',
        productIds: unavailableProducts,
      });
    }

    const token = issueGenericStorefrontToken({
      apiKeyId: apiKey.id,
      userId: user.id,
      channel,
      allowedDomain,
      appId,
      productIds,
    });
    return res.json({ token, tokenType: 'Bearer', expiresInSeconds: 300, productIds, channel });
  } catch (error) {
    console.error('Storefront token exchange error:', formatLogError(error));
    return res.status(500).json({ error: 'STOREFRONT_TOKEN_ISSUE_FAILED' });
  }
});

/**
 * POST /sdk/validate
 * Validate API key and domain
 */
router.post('/validate', authMiddleware, async (req: any, res: any) => {
  try {
    const user = req.user;
    const apiKey = req.apiKey;
    if (!requireShopperCredential(req, res)) return;
    if (!(await enforceSdkRequestDomain(req, res))) return;
    if (!enforceStorefrontProductScope(req, res, req.body?.productId)) return;
    if (apiKey.deliveryPausedAt) return res.status(403).json({ valid:false, error:'DELIVERY_CONFIRMATION_PAUSED' });
    const { garmentType = req.body?.garment_type ?? 'upper', garmentCategory, productId } = req.body ?? {};
    if (excludedGarment(garmentType, garmentCategory, req.body?.garment_type, req.body?.garment_category, productId)) {
      return res.status(422).json({ valid:false, ...unsupportedUpload });
    }
    if (!storefrontFamily(garmentType) || !storefrontFamily(req.body?.garment_type)) {
      return res.status(403).json({ valid:false, ...unavailableFamily(garmentType) });
    }
    const finalWhitelist = req.sdkDomainWhitelist as string;

    // Check subscription status
    const plan = getUserPlanContext(user);
    if (plan.inactive) {
      return res.status(403).json({
        valid: false,
        error: 'Subscription expired',
        reason: plan.blockedReason,
        message: plan.blockedReason === 'TRIAL_EXPIRED'
          ? 'Your DrapixAI trial has expired. Please upgrade your plan to continue.'
          : 'Your subscription has expired. Please renew to continue using DrapixAI.'
      });
    }

    // Get usage stats
    const now = new Date();
    const { used: rendersUsed, reserved: quotaReserved, purchasedCredits = 0, nextCreditExpiry } = await getUserQuotaUsage(prisma, user.id, now);

    res.json({ 
      valid: true,
      queueEnabled: queueEnabled(),
      plan: plan.normalizedPlan,
      planName: plan.planName,
      rendersUsed,
      quotaReserved,
      purchasedCredits, nextCreditExpiry,
      subscriptionQuality: plan.quality,
      quotaRemaining: Math.max(0, plan.quota - rendersUsed - quotaReserved) + remainingDeliveries(purchasedCredits, plan.quality),
      quota: plan.quota,
      domain: finalWhitelist,
      selectedPlan: user.selectedPlan || null,
      subscriptionPlan: user.subscriptionPlan || null,
      subscriptionStatus: user.subscriptionStatus || null,
      trialDaysLeft: plan.trialDaysLeft
    });
  } catch (error) {
    console.error('Validation error:', formatLogError(error));
    res.status(500).json({ error: 'Validation failed' });
  }
});

// Historical jobs remain available to the existing legacy read/cleanup routes.
router.post('/render', authMiddleware, legacyRenderGone);

/**
 * POST /sdk/tryon
 * Direct binary try-on (person + cloth) via AI service
 */
router.post('/tryon', authMiddleware, requireTryOnIntake, limitShopperBuffers, parseShopperUpload, async (req: any, res: any) => {
  res.setHeader('Cache-Control','private, no-store');
  if (rejectInvalidMultipartFields(req, res)) return;
  let usageTicket: QuotaTicket | null = null;
  try {
    const apiKey = req.apiKey;
    const user = req.user;
    const files = req.files as { [fieldname: string]: Express.Multer.File[] };
    const personFile = files?.person_image?.[0];
    const clothFile = files?.cloth_image?.[0];
    if (!requireShopperCredential(req, res)) return;
    if (!(await enforceSdkRequestDomain(req, res))) return;

    const explicitGarmentId = req.body.garment_id as string | undefined;
    const requestedProductId = req.body.productId as string | undefined;
    const garmentId = explicitGarmentId || requestedProductId;
    if (!enforceStorefrontProductScope(req, res, requestedProductId)) return;

    if (!personFile) {
      return res.status(400).json({
        error: 'Person image required',
        message: 'Please upload a person image'
      });
    }

    const shopperConsent = String(req.body?.shopper_consent || '').trim().toLowerCase();
    const privacyPolicyVersion = String(req.body?.privacy_policy_version || '').trim();
    if (shopperConsent !== 'true' || privacyPolicyVersion !== SHOPPER_PRIVACY_POLICY_VERSION) {
      return res.status(400).json({
        error: 'SHOPPER_CONSENT_REQUIRED',
        message: 'Explicit consent to transient try-on processing is required.',
        privacyPolicyVersion: SHOPPER_PRIVACY_POLICY_VERSION,
      });
    }
    res.setHeader('x-drapixai-media-retention', SHOPPER_MEDIA_RETENTION);
    res.setHeader('x-drapixai-training-use', SHOPPER_TRAINING_USE);

    if (!(await isAllowedImageFileContent(personFile)) || (clothFile && !(await isAllowedImageFileContent(clothFile)))) {
      return res.status(400).json({
        error: 'INVALID_IMAGE_CONTENT',
        message: 'Uploaded image content must match a supported JPEG, PNG, or WebP file.'
      });
    }

    if (!garmentId) {
      return res.status(409).json({ error: 'APPROVED_STOCK_GARMENT_REQUIRED' });
    }

    const now = new Date();
    const plan = getUserPlanContext(user);
    const publicApi = Boolean(res.locals.publicTryOnReceipt);
    const metered = publicApi && user.planType === 'api_metered' && meteredEnabled();
    if (!metered && !plan.active) {
      return res.status(403).json({
        error: 'No active subscription',
        reason: plan.blockedReason,
        message: plan.blockedReason === 'TRIAL_EXPIRED'
          ? 'Your DrapixAI trial has expired. Please upgrade your plan to continue.'
          : 'Please upgrade your plan to continue using DrapixAI'
      });
    }
    // The locked quota transaction chooses monthly units or an eligible top-up.
    // A preliminary monthly-only check would incorrectly deny purchased credits.

    if (excludedGarment(req.body.garment_type, req.body.garment_category, req.body.category, req.body.garment_profile, requestedProductId, explicitGarmentId)) {
      return res.status(422).json(unsupportedUpload);
    }
    if (!storefrontFamily(req.body.garment_type)) {
      return res.status(catalogFamily(req.body.garment_type) ? 403 : 400).json(unavailableFamily(req.body.garment_type));
    }
    const garmentType = normalizeGarmentType(req.body.garment_type || 'upper');
    if (!garmentType) {
      return res.status(400).json({ error: 'UNSUPPORTED_GARMENT_TYPE' });
    }
    if (garmentType === 'lower' && !ENABLE_LOWER_BODY) {
      return res.status(403).json({ error: 'LOWER_BODY_NOT_ENABLED' });
    }

    const requestStartedAt = Date.now();
    const requestId = crypto.randomUUID();
    const key = publicApi ? String(req.headers['idempotency-key'] ?? '').trim()
      : req.body?.queueNonce ?? req.headers['idempotency-key'];
    if (key !== undefined && (typeof key !== 'string' || !/^[A-Za-z0-9._:-]{16,128}$/.test(key))) {
      return res.status(400).json({ error: 'INVALID_RECOVERY_KEY' });
    }
    const session = previewSession(req);
    const vault = session && key ? previewService(req.app) : undefined;

    await appendSecurityAudit(prisma, {
      actorUserId: user.id,
      actorRole: user.role,
      action: 'privacy.tryon_consent.accepted',
      targetType: 'tryon_request',
      targetId: requestId,
      requestId,
      ip: req.ip,
      metadata: {
        privacyPolicyVersion,
        eligibility: 'adult_declaration',
        productId: requestedProductId || null,
        mediaRetention: vault ? PREVIEW_RETENTION_POLICY : SHOPPER_MEDIA_RETENTION,
        modelTrainingUse: SHOPPER_TRAINING_USE,
      },
    });

    try {
      const personBytes = personFile.buffer;
      const garment = requestedProductId
        ? await resolveConfirmedGarmentForProduct(prisma, user.id, requestedProductId)
        : await prisma.garment.findUnique({ where: { userId_garmentId: { userId: user.id, garmentId } } });
      if (!garment || (explicitGarmentId && garment.garmentId !== explicitGarmentId)) {
        return res.status(409).json({ error: 'GARMENT_MAPPING_NOT_CONFIRMED',
          message: 'Confirm this product’s garment pairing in the dashboard before storefront try-on.' });
      }
      if (normalizeGarmentType(garment.garmentType) !== garmentType) {
        return res.status(409).json({ error: 'GARMENT_TYPE_MISMATCH' });
      }
      if (!garment.cacheKey) return res.status(409).json({ error: 'GARMENT_NOT_READY' });
      if (garment.status === 'pending') return res.status(403).json({ error: 'GARMENT_PENDING_APPROVAL' });
      if (garment.status === 'rejected') return res.status(403).json({ error: 'GARMENT_REJECTED', reason: garment.rejectedReason || '' });
      if (!stockSkuApproved(garment)) {
        return res.status(409).json({ error: 'GARMENT_CACHE_STALE',
          message: 'Prepare this SKU with the current stock model and approve it before storefront try-on.' });
      }
      const cacheInfo = await getCacheImageInfo(garment.cacheKey, garmentType);
      if (!cacheInfo.ok) return res.status(409).json({ error: 'GARMENT_CACHE_MISS' });
      if (!cacheInfo.matchesExpectedSize || !cacheInfo.matchesExpectedVersion) {
        return res.status(409).json({ error: 'GARMENT_CACHE_QUALITY_MISMATCH',
          message: 'Rebuild and review this garment cache before storefront try-on.' });
      }
      const selectedQuality = inferenceQuality(req.body.quality, metered ? 'standard' : plan.quality, garmentType);
      if (!selectedQuality) {
        return res.status(400).json({ error: 'INVALID_QUALITY',
          message: 'The requested quality is unavailable for this subscription or garment.' });
      }
      const garmentReviewUrl = garment.thumbnailUrl || garment.originalUrl || undefined;
      const payload = {
        user_id: String(user.id),
        person_image_base64: personBytes.toString('base64'),
        cloth_image_base64: '',
        quality: selectedQuality,
        garment_type: garmentType,
        garment_category: garmentType === 'lower'
          ? resolveLowerCategory(garment.category || req.body.garment_category, garment.productName || garment.displayName)
          : undefined,
        cloth_cache_key: garment.cacheKey,
      };

      const owner = { userId: user.id, apiKeyId: apiKey.id, productId: garmentId, publicApi };
      const binding = bindTryOn(owner, key ?? requestId, personBytes, [
        garment.garmentId, garment.cacheKey, selectedQuality, garmentType, payload.garment_category, session,
      ]);
      personBytes.fill(0);
      const admission = await reserveTryOnUsage(prisma, user.id, apiKey.id, requestId, 'tryon', now, publicApi, binding, selectedQuality);
      if (!admission.ok && admission.reason === 'IDEMPOTENCY_CONFLICT') return res.status(409).json({ error: admission.reason });
      if (!admission.ok && admission.reason === 'REQUEST_ALREADY_RESERVED') {
        const previous = await lookupTryOn(prisma, owner, key);
        if (!previous) return res.status(409).json({ error: admission.reason });
        const status = recoveryStatus(previous);
        return res.status(status === 'expired' ? 410 : previous.tryOnResultId ? 200 : 202)
          .json({ reservationId: previous.id, status, resultId: previous.tryOnResultId });
      }
      if (!admission.ok) return res.status(admission.reason === 'QUOTA_EXCEEDED' ? 429 : 403).json({ error: admission.reason });
      usageTicket = admission.ticket;
      res.setHeader('x-drapixai-reservation-id', usageTicket.id);
      const connection = aiRequestSignal(req, res);
      let disconnectedAt: number | undefined;
      connection.addEventListener('abort', () => { disconnectedAt = Date.now(); }, { once: true });
      const slot = await acquireTryOnSlot(user.id, aiRequestSignal(req, res),
        queueReference(user.id, apiKey.id, requestedProductId, req.body?.queueNonce));
      if (!slot.ok) {
        const unavailable = slot.reason === 'CONCURRENCY_CONTROL_UNAVAILABLE';
        res.setHeader('Retry-After', '2');
        return res.status(unavailable ? 503 : 429).json({
          error: slot.reason,
          message: slot.reason === 'TENANT_CONCURRENCY_LIMIT'
            ? 'This brand already has the maximum number of active try-ons. Retry shortly.'
            : slot.reason === 'GLOBAL_CAPACITY_BUSY'
              ? 'DrapixAI is processing the current GPU capacity. Retry shortly.'
              : 'Try-on capacity control is temporarily unavailable.',
        });
      }

      const publicReceipt: PublicTryOnReceipt | undefined = res.locals.publicTryOnReceipt;
      const aiResponse = await dispatchTryOnWithUsage(prisma, usageTicket, slot.lease, (reservationId) => {
        if (!inferenceQuality(payload.quality, admission.plan.quality, payload.garment_type)) throw new TryOnAuthorizationChanged();
        if (publicReceipt) res.locals.publicTryOnOutcomePending = true;
        return aiFetch(`${AI_URL}/ai/tryon/base64`, {
          method: 'POST',
          // Keep listening for the bounded worker receipt after the shopper leaves.
          signal: slot.lease.signal,
          headers: getAiHeaders({
            'Content-Type': 'application/json',
            'X-Request-ID': slot.lease.token,
            ...(AI_SERVICE_TOKEN ? { 'x-drapixai-quota-reservation': reservationId } : {}),
          }),
          body: JSON.stringify(payload)
        });
      });

      if (!aiResponse.ok) {
        res.locals.publicTryOnOutcomePending = false;
        const errText = await aiResponse.text();
        const safeError = sanitizeUpstreamError('AI_TRYON_FAILED', errText);
        return res.status(aiResponse.status).json({
          error: safeError,
          message: 'DrapixAI could not complete this try-on. Please retry with a clearer front-facing photo and a ready garment.',
        });
      }

      const buffer = Buffer.from(await aiResponse.arrayBuffer());
      const contentType = detectImageMimeType(buffer);
      const modelReceipt = stockFashnReceipt(aiResponse.headers, garmentType);
      const returnedQuality = aiResponse.headers.get('x-drapixai-quality-mode');
      if (!contentType || !modelReceipt || returnedQuality !== selectedQuality) {
        try {
          if (!await releaseProvenNoResultUsage(prisma, usageTicket, 'ai_terminal_failure')) {
            throw new Error('QUOTA_RESERVATION_ALREADY_SETTLED');
          }
        } catch {
          throw new Error('TRYON_QUOTA_RECONCILIATION_REQUIRED');
        }
        res.locals.publicTryOnOutcomePending = false;
        return res.status(502).json({
          error: modelReceipt ? 'TRY_ON_OUTPUT_MISSING' : 'TRYON_MODEL_IDENTITY_MISMATCH',
          message: 'DrapixAI could not verify a deliverable preview. This request did not use your quota.',
        });
      }
      const engine = aiResponse.headers.get('x-drapixai-engine') || '';
      const qualityScore = aiResponse.headers.get('x-drapixai-quality-score') || '';
      const candidateCount = aiResponse.headers.get('x-drapixai-candidate-count') || '';
      const warnings = aiResponse.headers.get('x-drapixai-warnings') || '';
      const processingMs = aiResponse.headers.get('x-drapixai-processing-ms') || '';
      const timingJson = aiResponse.headers.get('x-drapixai-timing-json') || '';
      const qualityJson = aiResponse.headers.get('x-drapixai-quality-json') || '';
      const qualityMode = returnedQuality;
      const qualityProfile = aiResponse.headers.get('x-drapixai-quality-profile') || '';
      const parsedTimingJson = parseJsonSafe<Record<string, unknown>>(timingJson);
      const parsedQualityJson = parseJsonSafe<Record<string, unknown>>(qualityJson);
      const storedTimingJson = {
        ...(parsedTimingJson || {}),
        ...(parsedQualityJson ? { metrics: parsedQualityJson } : {}),
      };
      const latencyMs = Date.now() - requestStartedAt;
      const combinedWarnings = parseWarningsHeader(warnings);
      const latencyWarnings = latencyMs > TRYON_LATENCY_TARGET_MS
        ? [...combinedWarnings, `LATENCY_OVER_${TRYON_LATENCY_TARGET_MS}MS`]
        : combinedWarnings;
      const parsedQualityScore = parseNumberHeader(qualityScore);
      const confidenceBadge = getTryOnConfidenceBadge({
        qualityScore: parsedQualityScore,
        latencyMs,
        warnings: latencyWarnings,
        timingJson: storedTimingJson,
      });
      const productAccuracyReport = buildProductAccuracyReport({
        qualityScore: parsedQualityScore,
        latencyMs,
        warnings: latencyWarnings,
        timingJson: storedTimingJson,
      });
      const resultStatus = (AUTO_REJECT_BAD_RESULTS || latencyWarnings.some(w => w.startsWith('PERCEPTUAL_EVALUATION_'))) && shouldAutoRejectTryOn({
        qualityScore: parsedQualityScore,
        latencyMs,
        warnings: latencyWarnings,
        timingJson: storedTimingJson,
      })
        ? 'rejected'
        : 'generated';

      const nonce = crypto.randomBytes(32).toString('hex');
      const proof = deliveryDigest(nonce, crypto.createHash('sha256').update(buffer).digest('hex'));
      const retain = vault && session && resultStatus === 'generated';
      if (retain) {
        await vault.save(usageTicket, session, buffer, nonce, disconnectedAt);
        res.setHeader('x-drapixai-media-retention', PREVIEW_RETENTION_POLICY);
      }
      const tryOnResult = await commitTryOnResultUsage(prisma, usageTicket, {
          userId: user.id,
          apiKeyId: apiKey.id,
          requestId,
          garmentId: garment.garmentId,
          productId: requestedProductId || undefined,
          personImageUrl: null,
          garmentImageUrl: garmentReviewUrl,
          resultImageUrl: null,
          engine: engine || 'unknown',
          qualityScore: parsedQualityScore,
          candidateCount: parseNumberHeader(candidateCount) || 1,
          timingJson: Object.keys(storedTimingJson).length > 0 ? storedTimingJson as Prisma.InputJsonValue : undefined,
          processingMs: parseNumberHeader(processingMs),
          latencyMs,
          warnings: latencyWarnings,
          status: resultStatus,
          rejectedAt: resultStatus === 'rejected' ? new Date() : undefined,
      }, async (transaction, result) => {
        await appendSecurityAuditInTransaction(transaction, {
          actorUserId: user.id,
          actorRole: user.role,
          ...(retain ? { action: 'privacy.tryon_preview.encrypted' } : { action: 'privacy.tryon_media.not_retained' }),
          targetType: 'tryon_result',
          targetId: String(result.id),
          requestId,
          ip: req.ip,
          metadata: {
            personImageStored: false,
            resultImageStored: Boolean(retain),
            modelTrainingUse: 'none',
            garmentAssetStored: Boolean(garmentReviewUrl),
          },
        });
        if (publicReceipt) await completePublicTryOn(transaction, publicReceipt, result);
      }, proof);

      if (resultStatus === 'rejected') {
        return res.status(422).json({
          error: 'TRYON_RESULT_NOT_PUBLISHABLE',
          message: 'DrapixAI could not produce a storefront-safe try-on for this photo and product. Please retry with a clearer front-facing photo.',
          tryOnResultId: tryOnResult.id,
          confidenceBadge,
          qualityScore: parsedQualityScore,
          latencyMs,
          warnings: latencyWarnings,
          productAccuracyReport,
        });
      }

      res.setHeader('Content-Type', contentType);
      res.set(modelReceipt);
      res.setHeader('x-drapixai-tryon-result-id', String(tryOnResult.id));
      res.setHeader('x-drapixai-delivery-nonce', nonce);
      if (engine) res.setHeader('x-drapixai-engine', engine);
      if (qualityScore) res.setHeader('x-drapixai-quality-score', qualityScore);
      if (candidateCount) res.setHeader('x-drapixai-candidate-count', candidateCount);
      if (latencyWarnings.length > 0) res.setHeader('x-drapixai-warnings', latencyWarnings.join(','));
      if (processingMs) res.setHeader('x-drapixai-processing-ms', processingMs);
      res.setHeader('x-drapixai-latency-ms', String(latencyMs));
      res.setHeader('x-drapixai-latency-target-ms', String(TRYON_LATENCY_TARGET_MS));
      if (timingJson) res.setHeader('x-drapixai-timing-json', timingJson);
      if (qualityJson) res.setHeader('x-drapixai-quality-json', qualityJson);
      res.setHeader('x-drapixai-confidence-badge', confidenceBadge);
      res.setHeader('x-drapixai-product-accuracy-json', JSON.stringify(productAccuracyReport));
      res.setHeader('x-drapixai-quality-mode', qualityMode);
      if (qualityProfile) res.setHeader('x-drapixai-quality-profile', qualityProfile);
      res.setHeader('x-drapixai-garment-source', 'cache');
      res.setHeader('x-drapixai-garment-cache-status', 'verified');
      res.setHeader('x-drapixai-garment-cache-version', getExpectedCacheVersion(garmentType));
      res.send(buffer);
    } finally {
      if (usageTicket) {
        await releaseUndispatchedUsage(prisma, usageTicket).catch((error) =>
          console.error('Quota cleanup failed:', formatLogError(error)));
      }
    }
  } catch (error) {
    if (error instanceof TryOnAuthorizationChanged) {
      return res.status(403).json({ error: 'TRYON_AUTHORIZATION_CHANGED' });
    }
    console.error('Try-on error:', formatLogError(error));
    const failure = aiTransportFailure(error) || (res.locals.publicTryOnOutcomePending
      ? aiTransportFailure(new Error('AI_WORK_OUTCOME_UNCONFIRMED')) : undefined);
    if (failure) return res.status(failure.status).json(failure.body);
    res.status(500).json({ error: 'Try-on failed' });
  } finally {
    for (const file of Object.values(req.files ?? {}).flat() as Express.Multer.File[]) file.buffer?.fill(0);
  }
});

/**
 * POST /sdk/tryon-feedback
 * Store metadata-only storefront feedback for quality and reliability analytics.
 * Shopper photos and generated previews are never attached or used for training.
 */
router.post('/tryon-feedback', authMiddleware, async (req: any, res: any) => {
  try {
    if (!requireShopperCredential(req, res)) return;
    if (!(await enforceSdkRequestDomain(req, res))) return;
    const user = req.user;
    const tryOnResultId = Number(req.body?.tryOnResultId || req.body?.try_on_result_id || 0);
    if (!tryOnResultId) {
      return res.status(400).json({ error: 'TRYON_RESULT_ID_REQUIRED' });
    }

    const result = await prisma.tryOnResult.findUnique({ where: { id: tryOnResultId } });
    if (!result || !ownsTenantResource(user.id, result.userId)) {
      return res.status(404).json({ error: 'TRYON_RESULT_NOT_FOUND' });
    }
    if (!enforceStorefrontProductScope(req, res, result.productId)) return;

    const feedback = await prisma.tryOnFeedback.create({
      data: {
        tryOnResultId,
        userId: user.id,
        looksReal: typeof req.body?.looksReal === 'boolean' ? req.body.looksReal : undefined,
        bodyChanged: Boolean(req.body?.bodyChanged),
        garmentChanged: Boolean(req.body?.garmentChanged),
        faceChanged: Boolean(req.body?.faceChanged),
        badHands: Boolean(req.body?.badHands),
        badNeck: Boolean(req.body?.badNeck),
        badSleeves: Boolean(req.body?.badSleeves),
        regenerateReason: typeof req.body?.regenerateReason === 'string' ? req.body.regenerateReason : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
      }
    });

    res.json({ ok: true, feedbackId: feedback.id });
  } catch (error) {
    console.error('Try-on feedback error:', formatLogError(error));
    res.status(500).json({ error: 'TRYON_FEEDBACK_FAILED' });
  }
});

/**
 * POST /sdk/garments
 * Upload + preprocess garment, store cache key
 */
router.post('/garments', authMiddleware, requireDashboardProxy, requireTryOnIntake, garmentUpload.single('cloth_image'), async (req: any, res: any) => {
  if (rejectInvalidMultipartFields(req, res)) return;
  try {
    const user = req.user;
    const requestedGarmentId = String(req.body.garment_id || req.body.productId || '').trim();
    const requestedCategory = String(req.body.category || '').trim();
    const requestedProductName = String(req.body.product_name || req.body.display_name || '').trim();
    const requestedProfile = String(req.body.garment_profile || '').trim();
    const requestedGarmentType = catalogFamily(req.body.garment_type || 'upper');
    const adminBypass = String(req.body.admin_bypass || '').toLowerCase() === 'true';

    if (!requestedGarmentType) return res.status(400).json(unsupportedUpload);

    if (!req.file) {
      return res.status(400).json({ error: 'CLOTH_IMAGE_REQUIRED' });
    }

    if (!(await isAllowedImageFileContent(req.file))) {
      return res.status(400).json({ error: 'INVALID_IMAGE_CONTENT' });
    }

    const fileLabel = path.parse(req.file.originalname || '').name || 'garment';
    const rule = uploadRule(requestedGarmentType, requestedCategory, requestedProductName, fileLabel, requestedGarmentId, requestedProfile);
    if (!rule) return res.status(422).json(unsupportedUpload);
    const garmentId = requestedGarmentId || buildGarmentAssetId(fileLabel);
    const displayName = humanizeIdentifier(requestedGarmentId || fileLabel);

    const clothBytes = fs.readFileSync(req.file.path);
    const originalHash = crypto.createHash('sha256').update(clothBytes).digest('hex');
    if (inventoryOnly(requestedGarmentType, rule.key)) {
      const saved = await saveCatalogPhoto(user.id, req.file, garmentId, displayName, requestedProductName || displayName,
        requestedGarmentType, rule.label, originalHash);
      return res.status(saved.error ? 409 : 200).json(saved);
    }
    const originalUrl = await uploadOriginalGarment(user.id, garmentId, req.file.path, req.file.mimetype);

    const payload = {
      cloth_image_base64: clothBytes.toString('base64'),
      brand_id: String(user.id),
      garment_id: garmentId,
      category: requestedCategory || undefined,
      product_name: requestedProductName || displayName,
      garment_profile: requestedProfile || undefined,
      garment_type: requestedGarmentType,
      admin_bypass: adminBypass
    };

    const aiResponse = await aiFetch(`${AI_URL}/ai/garment/preprocess/base64`, {
      method: 'POST',
      headers: getAiHeaders({
        'Content-Type': 'application/json',
        ...(adminBypass && ADMIN_TOKEN ? { 'x-admin-token': ADMIN_TOKEN } : {})
      }),
      body: JSON.stringify(payload)
    });

    if (!aiResponse.ok) {
      const errText = await aiResponse.text();
      const error = getGarmentValidationCode(errText || 'AI_SERVICE_ERROR');
      return res.status(aiResponse.status).json({
        error,
        message: getGarmentValidationMessage(error),
      });
    }

    const result = await aiResponse.json() as GarmentPreprocessResponse;
    const cacheKey = result.cache_key;
    if (!stockPreparationKey(cacheKey, requestedGarmentType, user.id, garmentId, originalHash)) {
      return res.status(502).json({ error: 'GARMENT_CACHE_MISMATCH' });
    }
    const normalizedCategory = requestedCategory || result.profile_label || (requestedGarmentType === 'lower' ? 'Lower-Body Garment' : 'Upper-Body Garment');
    const normalizedProductName = requestedProductName || displayName;

    const thumbnailUrl = await uploadThumbnail(user.id, garmentId, Buffer.from(result.image_base64, 'base64'));
    const status = 'pending';
    await prisma.garment.upsert({
      where: { userId_garmentId: { userId: user.id, garmentId } },
      update: {
        cacheKey,
        displayName,
        originalHash,
        originalUrl,
        thumbnailUrl,
        status,
        category: normalizedCategory,
        garmentType: requestedGarmentType,
        productName: normalizedProductName,
      },
      create: {
        userId: user.id,
        garmentId,
        displayName,
        cacheKey,
        originalHash,
        originalUrl,
        thumbnailUrl,
        status,
        category: normalizedCategory,
        garmentType: requestedGarmentType,
        productName: normalizedProductName,
      }
    });
    await recomputeGarmentMatchesForUser(prisma, user.id);

    res.json({
      garmentId,
      displayName,
      cacheKey,
      didProcess: result.did_process,
      reason: result.reason,
      status,
      category: normalizedCategory,
      garmentType: requestedGarmentType,
      supportLevel: result.support_level || 'launch_ready',
      warnings: result.warnings || [],
    });
  } catch (error) {
    console.error('Garment upload error:', formatLogError(error));
    res.status(500).json({ error: 'Garment upload failed' });
  } finally {
    removeUploadedFile(req.file);
  }
});

/**
 * POST /sdk/garments/bulk
 * Bulk upload garments as standalone assets
 */
router.post('/garments/bulk', authMiddleware, requireDashboardProxy, requireTryOnIntake, garmentUpload.array('cloth_images', 20), async (req: any, res: any) => {
  if (rejectInvalidMultipartFields(req, res)) return;
  try {
    const user = req.user;
    const files = req.files as Express.Multer.File[];
    if (!files || files.length === 0) {
      return res.status(400).json({ error: 'FILES_REQUIRED' });
    }

    const results: any[] = [];
    const requestedGarmentType = catalogFamily(req.body?.garment_type || 'upper');
    const category = String(req.body?.category || '').trim();
    if (!requestedGarmentType || excludedGarment(category, req.body?.garment_profile, req.body?.product_name)) {
      return res.status(422).json(unsupportedUpload);
    }
    for (const file of files) {
      const fileLabel = path.parse(file.originalname).name;
      if (!fileLabel) {
        results.push({ file: file.originalname, error: 'INVALID_FILENAME' });
        continue;
      }
      if (!(await isAllowedImageFileContent(file))) {
        results.push({ file: file.originalname, error: 'INVALID_IMAGE_CONTENT' });
        continue;
      }
      const rule = uploadRule(requestedGarmentType, category, '', fileLabel);
      if (!rule) {
        results.push({ file: file.originalname, ...unsupportedUpload });
        continue;
      }
      const garmentId = buildGarmentAssetId(fileLabel);
      const displayName = humanizeIdentifier(fileLabel);
      const clothBytes = fs.readFileSync(file.path);
      const originalHash = crypto.createHash('sha256').update(clothBytes).digest('hex');
      if (inventoryOnly(requestedGarmentType, rule.key)) {
        results.push(await saveCatalogPhoto(user.id, file, garmentId, displayName, displayName, requestedGarmentType, rule.label, originalHash));
        continue;
      }
      const originalUrl = await uploadOriginalGarment(user.id, garmentId, file.path, file.mimetype);
      const payload = {
        cloth_image_base64: clothBytes.toString('base64'),
        brand_id: String(user.id),
        garment_id: garmentId,
        category: category || undefined,
        product_name: displayName,
        garment_type: requestedGarmentType,
        admin_bypass: false
      };
      const aiResponse = await aiFetch(`${AI_URL}/ai/garment/preprocess/base64`, {
        method: 'POST',
        headers: getAiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload)
      });
      if (!aiResponse.ok) {
        const errText = await aiResponse.text();
        const error = getGarmentValidationCode(errText || 'AI_SERVICE_ERROR');
        results.push({
          garmentId,
          error,
          message: getGarmentValidationMessage(error),
        });
        continue;
      }
      const result = await aiResponse.json() as GarmentPreprocessResponse;
      const cacheKey = result.cache_key;
      if (!stockPreparationKey(cacheKey, requestedGarmentType, user.id, garmentId, originalHash)) {
        results.push({ garmentId, error: 'GARMENT_CACHE_MISMATCH', message: 'Garment preparation returned an unexpected cache identity.' });
        continue;
      }
      const normalizedCategory = category || result.profile_label || (requestedGarmentType === 'lower' ? 'Lower-Body Garment' : 'Upper-Body Garment');
      const thumbnailUrl = await uploadThumbnail(user.id, garmentId, Buffer.from(result.image_base64, 'base64'));
      const status = 'pending';
      await prisma.garment.upsert({
        where: { userId_garmentId: { userId: user.id, garmentId } },
        update: {
          cacheKey,
          displayName,
          originalHash,
          originalUrl,
          thumbnailUrl,
          status,
          category: normalizedCategory,
          garmentType: requestedGarmentType,
          productName: displayName,
        },
        create: {
          userId: user.id,
          garmentId,
          displayName,
          cacheKey,
          originalHash,
          originalUrl,
          thumbnailUrl,
          status,
          category: normalizedCategory,
          garmentType: requestedGarmentType,
          productName: displayName,
        }
      });
      results.push({
        garmentId,
        displayName,
        cacheKey,
        status,
        category: normalizedCategory,
        garmentType: requestedGarmentType,
        supportLevel: result.support_level || 'launch_ready',
        warnings: result.warnings || [],
      });
    }

    await recomputeGarmentMatchesForUser(prisma, user.id);

    res.json({ items: results });
  } catch (error) {
    console.error('Garment bulk error:', formatLogError(error));
    res.status(500).json({ error: 'Garment bulk upload failed' });
  } finally {
    const files = req.files as Express.Multer.File[];
    if (files) {
      for (const file of files) {
        removeUploadedFile(file);
      }
    }
  }
});

/**
 * GET /sdk/garments/:garmentId
 * Get cached garment info
 */
router.get('/garments/:garmentId', authMiddleware, requireDashboardProxy, async (req: any, res: any) => {
  try {
    const user = req.user;
    const garmentId = String(req.params.garmentId || '').trim();
    if (!garmentId) {
      return res.status(400).json({ error: 'GARMENT_ID_REQUIRED' });
    }
    const garment = await prisma.garment.findUnique({
      where: { userId_garmentId: { userId: user.id, garmentId } }
    });
    if (!garment) {
      return res.status(404).json({ error: 'GARMENT_NOT_FOUND' });
    }
    const match = await prisma.garmentMatch.findUnique({
      where: { userId_garmentId: { userId: user.id, garmentId } }
    });
    res.json({
      garmentId: garment.garmentId,
      displayName: garment.displayName,
      cacheKey: garment.cacheKey,
      status: garment.status === 'ready' && !stockSkuApproved(garment) ? 'missing' : garment.status,
      productName: garment.productName,
      category: garment.category,
      garmentType: garment.garmentType,
      sourceImageUrl: garment.sourceImageUrl,
      matchStatus: match?.status || 'unmatched',
      suggestedProductId: match?.suggestedProductId || null,
      confirmedProductId: match?.confirmedProductId || null,
      matchConfidence: match?.confidence ?? null,
      matchReason: match?.matchReason || null,
      updatedAt: garment.updatedAt
    });
  } catch (error) {
    console.error('Garment fetch error:', formatLogError(error));
    res.status(500).json({ error: 'Failed to fetch garment' });
  }
});

/**
 * GET /sdk/garments
 * List garments for current user
 */
router.get('/garments', authMiddleware, requireDashboardProxy, async (req: any, res: any) => {
  try {
    const user = req.user;
    const cursor = readCatalogCursor(req.query.cursor);
    if (!cursor) return res.status(400).json({ error: 'INVALID_CATALOG_CURSOR' });
    res.json(await listGarmentsWithMatchState(user.id, cursor));
  } catch (error) {
    console.error('Garment list error:', formatLogError(error));
    res.status(500).json({ error: 'Failed to list garments' });
  }
});

/**
 * GET /sdk/catalog
 * List discovered catalog products
 */
router.get('/catalog', authMiddleware, requireDashboardProxy, async (req: any, res: any) => {
  try {
    const user = req.user;
    const cursor = readCatalogCursor(req.query.cursor);
    if (!cursor) return res.status(400).json({ error: 'INVALID_CATALOG_CURSOR' });
    const rows = await prisma.catalogProduct.findMany({
      where: { userId: user.id, ...cursor }, orderBy: [...catalogOrder], take: catalogFetchSize,
      select: { id: true, productId: true, productName: true, category: true, garmentType: true, imageUrl: true, status: true, updatedAt: true },
    });
    const { items, nextCursor } = catalogPage(rows);
    res.json({
      nextCursor,
      items: items.map((item) => ({
        productId: item.productId,
        productName: item.productName,
        category: item.category,
        garmentType: item.garmentType,
        imageUrl: item.imageUrl,
        status: item.status,
        updatedAt: item.updatedAt,
      }))
    });
  } catch (error) {
    console.error('Catalog list error:', formatLogError(error));
    res.status(500).json({ error: 'Failed to list catalog products' });
  }
});

const syncCatalogHandler = async (req: any, res: any) => {
  try {
    const user = req.user;
    const productIds: string[] = Array.isArray(req.body?.productIds) ? req.body.productIds : [];
    const rawItems: CatalogSyncInputItem[] = Array.isArray(req.body?.items) ? req.body.items : [];
    if (productIds.length === 0 && rawItems.length === 0) {
      return res.status(400).json({ error: 'PRODUCT_IDS_REQUIRED' });
    }

    if (productIds.length + rawItems.length > 100) {
      return res.status(400).json({ error: 'CATALOG_BATCH_TOO_LARGE', message: 'Submit up to 100 products per batch or use a catalog feed.' });
    }

    const normalizedItems = [
      ...productIds
        .map((pid) => normalizeCatalogItem({ productId: pid, garmentType: 'upper' }))
        .filter((item): item is NonNullable<typeof item> => Boolean(item)),
      ...rawItems
        .map((item) => normalizeCatalogItem(item))
        .filter((item): item is NonNullable<typeof item> => Boolean(item))
    ];

    const uniqueItems = Array.from(
      new Map(normalizedItems.map((item) => [item.productId, item])).values()
    );

    const { discovered, skipped } = await upsertCatalogProductsForUser(prisma, user.id, uniqueItems, 'manual_csv');

    await prisma.user.updateMany({
      where: { id: user.id, OR: [{ catalogLastSyncStatus: null }, { NOT: { catalogLastSyncStatus: { startsWith: 'FEED_QUEUED:' } } }] },
      data: {
        catalogLastSyncedAt: new Date(),
        catalogLastSyncStatus: `SYNCED_${discovered.length}_SKIPPED_${skipped.length}`,
      },
    });

    res.json({ items: discovered, skipped });
  } catch (error) {
    console.error('Garment sync error:', formatLogError(error));
    res.status(500).json({ error: 'Garment sync failed' });
  }
};

/**
 * POST /sdk/catalog/sync
 * Discover catalog products for matching
 */
router.post('/catalog/sync', authMiddleware, requireDashboardProxy, syncCatalogHandler);

/**
 * POST /sdk/garments/sync
 * Backward-compatible alias for catalog discovery
 */
router.post('/garments/sync', authMiddleware, requireDashboardProxy, syncCatalogHandler);

/**
 * POST /sdk/matches/:garmentId/confirm
 * Confirm a garment-to-product pairing
 */
router.post('/matches/:garmentId/confirm', authMiddleware, requireDashboardProxy, async (req: any, res: any) => {
  try {
    const user = req.user;
    const garmentId = String(req.params.garmentId || '').trim();
    const productId = String(req.body?.productId || '').trim();

    if (!garmentId || !productId) {
      return res.status(400).json({ error: 'GARMENT_AND_PRODUCT_REQUIRED' });
    }

    try {
      const match = await confirmGarmentMatch(prisma, user.id, garmentId, productId);
      return res.json({
        ok: true,
        garmentId,
        productId,
        status: match.status,
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : 'MATCH_CONFIRM_FAILED';
      return res.status(code === 'GARMENT_NOT_FOUND' || code === 'PRODUCT_NOT_FOUND' ? 404 : 400).json({ error: code });
    }
  } catch (error) {
    console.error('Match confirm error:', formatLogError(error));
    res.status(500).json({ error: 'MATCH_CONFIRM_FAILED' });
  }
});

/**
 * DELETE /sdk/matches/:garmentId/confirm
 * Clear a confirmed garment-to-product pairing
 */
router.delete('/matches/:garmentId/confirm', authMiddleware, requireDashboardProxy, async (req: any, res: any) => {
  try {
    const user = req.user;
    const garmentId = String(req.params.garmentId || '').trim();
    if (!garmentId) {
      return res.status(400).json({ error: 'GARMENT_ID_REQUIRED' });
    }

    await clearConfirmedGarmentMatch(prisma, user.id, garmentId);
    res.json({ ok: true, garmentId });
  } catch (error) {
    console.error('Match clear error:', formatLogError(error));
    res.status(500).json({ error: 'MATCH_CLEAR_FAILED' });
  }
});

/**
 * GET /sdk/garments/:garmentId/image
 * Proxy cached garment image
 */
router.get('/garments/:garmentId/image', authMiddleware, requireDashboardProxy, async (req: any, res: any) => {
  try {
    const user = req.user;
    const garmentId = String(req.params.garmentId || '').trim();
    if (!garmentId) return res.status(400).json({ error: 'GARMENT_ID_REQUIRED' });
    const garment = await prisma.garment.findUnique({
      where: { userId_garmentId: { userId: user.id, garmentId } }
    });
    if (!garment || !garment.cacheKey) {
      return res.status(404).json({ error: 'GARMENT_NOT_READY' });
    }
    const aiRes = await aiFetch(`${AI_URL}/ai/garment/cache?cache_key=${encodeURIComponent(garment.cacheKey)}`, {
      headers: getAiHeaders()
    });
    if (!aiRes.ok) {
      return res.status(404).json({ error: 'GARMENT_CACHE_MISS' });
    }
    const buffer = Buffer.from(await aiRes.arrayBuffer());
    res.setHeader('Content-Type', aiRes.headers.get('content-type') || 'image/png');
    res.send(buffer);
  } catch (error) {
    console.error('Garment image error:', formatLogError(error));
    res.status(500).json({ error: 'Garment image fetch failed' });
  }
});

/**
 * GET /sdk/garments/:garmentId/thumbnail
 * Proxy garment thumbnail
 */
router.get('/garments/:garmentId/thumbnail', authMiddleware, requireDashboardProxy, async (req: any, res: any) => {
  try {
    const user = req.user;
    const garmentId = String(req.params.garmentId || '').trim();
    if (!garmentId) return res.status(400).json({ error: 'GARMENT_ID_REQUIRED' });
    const garment = await prisma.garment.findUnique({
      where: { userId_garmentId: { userId: user.id, garmentId } }
    });
    if (!garment || !garment.thumbnailUrl) {
      return res.status(404).json({ error: 'THUMBNAIL_NOT_READY' });
    }
    if (garment.thumbnailUrl.startsWith('local:')) {
      const buffer = readLocalUploadFile(garment.thumbnailUrl);
      if (!buffer) return res.status(404).json({ error: 'THUMBNAIL_NOT_FOUND' });
      res.setHeader('Content-Type', garment.thumbnailUrl.endsWith('.webp') ? 'image/webp' : 'image/png');
      return res.send(buffer);
    }
    if (garment.thumbnailUrl.startsWith('s3://')) {
      const rest = garment.thumbnailUrl.replace('s3://', '');
      const [bucket, ...keyParts] = rest.split('/');
      const key = keyParts.join('/');
      const resp: any = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      const chunks: Buffer[] = [];
      for await (const chunk of resp.Body) chunks.push(chunk);
      res.setHeader('Content-Type', garment.thumbnailUrl.endsWith('.webp') ? 'image/webp' : 'image/png');
      return res.send(Buffer.concat(chunks));
    }
    return res.status(404).json({ error: 'THUMBNAIL_NOT_FOUND' });
  } catch (error) {
    console.error('Garment thumbnail error:', formatLogError(error));
    res.status(500).json({ error: 'Garment thumbnail fetch failed' });
  }
});

/**
 * GET /sdk/status/:jobId
 * Check render job status
 */
router.get('/status/:jobId', authMiddleware, requireLegacyAsyncRender, async (req: any, res: any) => {
  try {
    if (!(await enforceSdkRequestDomain(req, res))) return;
    const jobId = parseInt(req.params.jobId);
    const apiKey = req.apiKey;

    const render = await prisma.render.findUnique({ 
      where: { id: jobId } 
    });

    if (!render) {
      return res.status(404).json({ 
        error: 'Job not found',
        message: 'No render job found with this ID'
      });
    }

    if (render.apiKeyId !== apiKey.id) {
      return res.status(403).json({ 
        error: 'Access denied',
        message: 'This job does not belong to your API key'
      });
    }

    if (render.status === 'complete') {
      res.json({ 
        status: 'complete', 
        progress: 100,
        outputUrl: render.outputUrl,
        message: 'Your virtual try-on is ready!'
      });
    } else if (render.status === 'failed') {
      res.json({ 
        status: 'failed', 
        progress: render.progress,
        error: render.error || 'Processing failed',
        message: 'Something went wrong. Please try again.'
      });
    } else {
      res.json({ 
        status: render.status, 
        progress: render.progress,
        message: 'Your image is being processed...'
      });
    }
  } catch (error) {
    console.error('Status check error:', formatLogError(error));
    res.status(500).json({ error: 'Failed to check status' });
  }
});

/**
 * GET /sdk/result/:jobId
 * Get the final rendered image
 */
router.get('/result/:jobId', authMiddleware, requireLegacyAsyncRender, async (req: any, res: any) => {
  try {
    if (!(await enforceSdkRequestDomain(req, res))) return;
    const jobId = parseInt(req.params.jobId);
    const apiKey = req.apiKey;
    const user = req.user;

    const render = await prisma.render.findUnique({ 
      where: { id: jobId } 
    });

    if (!render) {
      return res.status(404).json({ error: 'Job not found' });
    }

    if (render.apiKeyId !== apiKey.id) {
      return res.status(403).json({ error: 'Access denied' });
    }

    if (render.status !== 'complete') {
      return res.status(400).json({ 
        error: 'Job not complete',
        message: 'Your image is still being processed'
      });
    }

    // Apply post-processing policy by active plan.
    if (render.outputUrl && (render.outputUrl.startsWith('session/') || render.outputUrl.startsWith('outputs/'))) {
      try {
        const watermarkedUrl = await processWithWatermark(
          render.outputUrl,
          getUserPlanContext(user).normalizedPlan
        );
        
        await prisma.render.update({
          where: { id: jobId },
          data: { outputUrl: watermarkedUrl }
        });
        
        res.json({ 
          status: 'complete',
          url: watermarkedUrl
        });
      } catch (watermarkError) {
        console.error('Watermark error:', formatLogError(watermarkError));
        res.json({ 
          status: 'complete',
          url: render.outputUrl
        });
      }
    } else {
      res.json({ 
        status: 'complete',
        url: render.outputUrl
      });
    }
  } catch (error) {
    console.error('Result error:', formatLogError(error));
    res.status(500).json({ error: 'Failed to get result' });
  }
});

/**
 * DELETE /sdk/job/:jobId
 * Cancel a pending job
 */
router.delete('/job/:jobId', authMiddleware, requireLegacyAsyncRender, async (req: any, res: any) => {
  try {
    if (!(await enforceSdkRequestDomain(req, res))) return;
    const jobId = parseInt(req.params.jobId);
    const apiKey = req.apiKey;

    const render = await prisma.render.findUnique({ 
      where: { id: jobId } 
    });

    if (!render) {
      return res.status(404).json({ error: 'Job not found' });
    }

    if (render.apiKeyId !== apiKey.id) {
      return res.status(403).json({ error: 'Access denied' });
    }

    if (render.status !== 'pending') {
      return res.status(400).json({ 
        error: 'Cannot cancel',
        message: 'Only pending jobs can be cancelled'
      });
    }

    await prisma.render.update({
      where: { id: jobId },
      data: { status: 'cancelled' }
    });

    res.json({ 
      success: true,
      message: 'Job has been cancelled'
    });
  } catch (error) {
    console.error('Cancel job error:', formatLogError(error));
    res.status(500).json({ error: 'Failed to cancel job' });
  }
});

export default router;
