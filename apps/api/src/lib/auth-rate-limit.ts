import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { createRateLimitMiddleware } from './rate-limit';

const windowMs = 15 * 60 * 1000;

// The web server signs a random browser identifier, never an IP or ID taken
// from request headers. The cookie uses a different MAC context. Neither
// value grants a session. Keep the ordinary IP policy outside private staging.
export function verifiedAuthClient(proof: string | undefined, key: string, now: number) {
  if (!proof || key.length < 32 || proof.length !== 108) return null;
  const parts = /^(\d{10})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(proof);
  if (!parts || Math.abs(Number(parts[1]) - now) > 30) return null;
  const expected = createHmac('sha256', key)
    .update('auth-client-v1:' + parts[1] + '.' + parts[2]).digest();
  return timingSafeEqual(expected, Buffer.from(parts[3], 'hex')) ? parts[2] : null;
}

const direct = createRateLimitMiddleware(10, windowMs);
const directLogout = createRateLimitMiddleware(10, windowMs, req => 'logout:' + req.ip);
// A new cookie must not permit unlimited requests. Bound all signed traffic
// together, with separate headroom for revoking sessions during a login burst.
const gateway = createRateLimitMiddleware(100, windowMs, () => 'auth:gateway');
const gatewayLogout = createRateLimitMiddleware(100, windowMs, () => 'auth:gateway:logout');

export const authRateLimit: RequestHandler = (req, res, next) => {
  const logout = /^\/logout\/?$/i.test(req.path);
  const privateBridge = process.env.DRAPIXAI_API_ENVIRONMENT === 'sandbox' &&
    process.env.DRAPIXAI_PRIVATE_AUTH_CLIENTS === '1';
  const proof = privateBridge && req.headers['x-drapixai-auth-client'];
  if (!proof) return (logout ? directLogout : direct)(req, res, next);

  const client = verifiedAuthClient(typeof proof === 'string' ? proof : undefined,
    process.env.DRAPIXAI_DASHBOARD_PROXY_TOKEN?.trim() || '', Math.floor(Date.now() / 1000));
  if (!client) return res.status(403).json({ error: 'INVALID_AUTH_CLIENT' });
  const limitBrowser = createRateLimitMiddleware(10, windowMs,
    () => (logout ? 'auth:logout:' : 'auth:client:') + client);
  return (logout ? gatewayLogout : gateway)(req, res, error =>
    error ? next(error) : limitBrowser(req, res, next));
};
