import { DRAP_CACHE, drapReceipt, drapWorkerReady, productionProfileConfigured } from './production-ai';

// Immutable release identities shared by the API, storefront and catalog preparation.
export const STOCK_UPPER_PROFILE = '93a662649c68b7346e192621d653a0ef3e1df6e94a66ee77ffde4af0394d8fe5';
export const STOCK_UPPER_CACHE = productionProfileConfigured() ? DRAP_CACHE : 'fashn-v15-stock-upper-v1-1024x1365';
export const STOCK_LOWER_CACHE = process.env.DRAPIXAI_LOWER_BODY_CACHE_VERSION || 'lower-v1-1024x1365';

export const stockFashnHeaders = [
  'x-drapixai-model-revision',
  'x-drapixai-model-category',
  'x-drapixai-model-adapter',
  'x-drapixai-stock-profile-sha256',
];

export function getExpectedCacheVersion(garmentType: string | null | undefined) {
  if (garmentType === 'lower' || garmentType === 'lower_body') return STOCK_LOWER_CACHE;
  if (!garmentType || garmentType === 'upper' || garmentType === 'upper_body') return STOCK_UPPER_CACHE;
  return null;
}

export function stockPreparationKey(key: unknown, family: string | null | undefined, userId: number | string, garmentId: string, hash: string): key is string {
  const version = getExpectedCacheVersion(family);
  if (!version || typeof key !== 'string') return false;
  const prefix = `${version}:${userId}:${garmentId}:`;
  if (!key.startsWith(prefix)) return false;
  const [profile, receivedHash, ...extra] = key.slice(prefix.length).split(':');
  return extra.length === 0 && /^[A-Za-z0-9_-]{1,80}$/.test(profile) && receivedHash === hash;
}

export function servingWorkerReady(report: unknown): boolean {
  return productionProfileConfigured() ? drapWorkerReady(report) : stockWorkerReady(report);
}

export function stockWorkerReady(report: unknown): boolean {
  if (!report || typeof report !== 'object') return false;
  const status = report as Record<string, unknown>;
  return status.status === 'ready' && status.model_ready === true && status.worker_ready === true
    && ['fashn_vton', 'fashn_vton_1_5', 'fashn'].includes(String(status.engine))
    && status.expected_stock_profile_sha256 === STOCK_UPPER_PROFILE;
}

export function stockSkuApproved(garment: { status: string; cacheKey: string | null; garmentType?: string | null }) {
  return garment.status === 'ready'
    && (!garment.garmentType || ['upper', 'upper_body', 'lower', 'lower_body'].includes(garment.garmentType))
    && Boolean(garment.cacheKey?.startsWith(getExpectedCacheVersion(garment.garmentType) + ':'));
}

export function stockFashnReceipt(headers: Headers, garmentType: 'upper' | 'lower' = 'upper'): Record<string, string> | null {
  if (productionProfileConfigured()) return drapReceipt(headers, garmentType);
  const category = garmentType === 'upper' ? 'tops' : 'bottoms';
  if (headers.get('x-drapixai-quality-mode') !== 'standard'
    || headers.get('x-drapixai-engine') !== 'fashn_vton_1_5'
    || headers.get('x-drapixai-model-category') !== category
    || headers.get('x-drapixai-model-adapter') !== 'none'
    || headers.get('x-drapixai-model-revision') !== '7720683168567eb5a2a4c67f15116c6e29c83ded') return null;
  // Lower garments use a separately gated worker. The upper profile digest belongs only to tops.
  if (garmentType === 'upper' && headers.get('x-drapixai-stock-profile-sha256') !== STOCK_UPPER_PROFILE) return null;
  return Object.fromEntries(stockFashnHeaders.filter(name => headers.has(name)).map(name => [name, headers.get(name)!]));
}
