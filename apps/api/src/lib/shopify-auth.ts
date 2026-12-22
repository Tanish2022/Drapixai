import crypto from 'crypto';

export const SHOPIFY_STATE_COOKIE = 'drapixai_shopify_state';

const getApiSecret = () => {
  const secret = (process.env.SHOPIFY_API_SECRET || '').trim();
  if (!secret) throw new Error('SHOPIFY_API_SECRET_NOT_CONFIGURED');
  return secret;
};

const getStateSecret = () => {
  const secret = (process.env.DRAPIXAI_SHOPIFY_STATE_SECRET || process.env.JWT_SECRET || '').trim();
  if (secret.length < 32) throw new Error('SHOPIFY_STATE_SECRET_NOT_CONFIGURED');
  return secret;
};

const safeEqual = (left: string, right: string) => {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
};

export const normalizeShopDomain = (value: unknown) => {
  const raw = String(value || '').trim().toLowerCase();
  const withoutProtocol = raw.replace(/^https?:\/\//, '').split('/')[0].split(':')[0];
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(withoutProtocol)) return null;
  if (process.env.DRAPIXAI_NEON_INTEGRATION === '1' && withoutProtocol !== process.env.DRAPIXAI_SHOPIFY_DEV_STORE) return null;
  return withoutProtocol;
};

export const normalizeOriginHost = (value: unknown) => {
  try {
    if (typeof value !== 'string') return null;
    const url = new URL(value);
    // A browser Origin is a serialized origin, never a path, userinfo or list.
    return url.protocol === 'https:' && !url.port && url.origin === value ? url.hostname : null;
  } catch {
    return null;
  }
};

export const verifyShopifyQueryHmac = (rawQuery: string) => {
  if (rawQuery.length > 8192) return false;
  const params = new URLSearchParams(rawQuery);
  if (Array.from(params.keys()).some((key) => params.getAll(key).length !== 1)) return false;
  const provided = params.get('hmac') || '';
  params.delete('hmac');
  params.delete('signature');
  const message = Array.from(params.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  const expected = crypto.createHmac('sha256', getApiSecret()).update(message).digest('hex');
  return Boolean(provided) && safeEqual(expected, provided);
};

export const verifyShopifyAppProxyQuery = (rawQuery: string, maxAgeSeconds = 300) => {
  if (rawQuery.length > 8192) return false;
  const params = new URLSearchParams(rawQuery);
  if (params.has('product_id') && params.has('productId')) return false;
  if (!/^\d+$/.test(params.get('timestamp') || '') || !/^[a-f0-9]{64}$/.test(params.get('signature') || '')) return false;
  if (normalizeShopDomain(params.get('shop')) !== params.get('shop') || !params.get('shop')) return false;
  for (const key of ['signature', 'shop', 'timestamp', 'product_id', 'productId', 'path_prefix', 'logged_in_customer_id']) {
    if (params.getAll(key).length > 1) return false;
  }
  const provided = params.get('signature') || '';
  params.delete('signature');

  const grouped = new Map<string, string[]>();
  for (const [key, value] of params.entries()) {
    const values = grouped.get(key) || [];
    values.push(value);
    grouped.set(key, values);
  }
  const message = Array.from(grouped.entries())
    .map(([key, values]) => `${key}=${values.join(',')}`)
    .sort()
    .join('');
  const expected = crypto.createHmac('sha256', getApiSecret()).update(message).digest('hex');
  const timestamp = Number(params.get('timestamp') || 0);
  const timestampValid = Number.isFinite(timestamp)
    && Math.abs(Math.floor(Date.now() / 1000) - timestamp) <= maxAgeSeconds;
  return timestampValid && Boolean(provided) && safeEqual(expected, provided);
};

type ShopifyStatePayload = { shop: string; nonce: string; exp: number };

export const createShopifyState = (shop: string) => {
  const payload: ShopifyStatePayload = {
    shop,
    nonce: crypto.randomBytes(24).toString('base64url'),
    exp: Math.floor(Date.now() / 1000) + 10 * 60,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', getStateSecret()).update(encoded).digest('base64url');
  return { state: `${encoded}.${signature}`, nonce: payload.nonce };
};

export const verifyShopifyState = (state: string): ShopifyStatePayload | null => {
  if (typeof state !== 'string' || state.length > 2048) return null;
  const parts = state.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;
  const expected = crypto.createHmac('sha256', getStateSecret()).update(encoded).digest('base64url');
  if (!safeEqual(expected, signature)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as ShopifyStatePayload;
    if (!payload || typeof payload.shop !== 'string' || normalizeShopDomain(payload.shop) !== payload.shop
      || typeof payload.nonce !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(payload.nonce)
      || !Number.isSafeInteger(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
};

export const readCookie = (cookieHeader: string | undefined, name: string) => {
  if (String(cookieHeader || '').length > 8192) return null;
  const entries = String(cookieHeader || '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`));
  if (entries.length !== 1) return null;
  try { return decodeURIComponent(entries[0].slice(name.length + 1)); } catch { return null; }
};

export const generateLinkToken = () => crypto.randomBytes(32).toString('base64url');
export const hashLinkToken = (token: string) => crypto.createHash('sha256').update(token, 'utf8').digest('hex');

export const verifyShopifyWebhookHmac = (rawBody: Buffer, provided: unknown) => {
  const expected = crypto.createHmac('sha256', getApiSecret()).update(rawBody).digest('base64');
  return safeEqual(expected, String(provided || ''));
};

export function shopifyEventTime(header: unknown, now = Date.now()): Date | null {
  // Preserve millisecond ordering even when Shopify sends nanosecond precision.
  if (typeof header !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(header)) return null;
  const time = new Date(header);
  if (!Number.isFinite(time.getTime()) || time.getTime() > now + 60_000) return null;
  return time.toISOString().slice(0,19) === header.slice(0,19) ? time : null;
}
