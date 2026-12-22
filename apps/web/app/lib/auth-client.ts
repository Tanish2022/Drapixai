import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { sessionCookie, sessionCookieName } from './session-cookie';

// Private SSH ingress has no distinct visitor IPs. This cookie conveys no
// authorization. A separate server-only MAC authenticates the rate-limit key.
export async function authClientHeaders(): Promise<Record<string, string>> {
  if (process.env.DRAPIXAI_PRIVATE_AUTH_CLIENTS !== '1') return {};
  const key = process.env.DRAPIXAI_DASHBOARD_PROXY_TOKEN?.trim();
  if (!key || key.length < 32) throw new Error('AUTH_CLIENT_KEY_UNAVAILABLE');
  const sign = (message: string) => createHmac('sha256', key).update(message).digest('hex');
  const store = await cookies();
  const name = sessionCookieName('drapixai_auth_client');
  const current = store.get(name)?.value || '';
  const parts = /^(\d{10})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(current);
  const now = Math.floor(Date.now() / 1000);
  const lifetime = 1800;
  let id: string;
  if (parts && Number(parts[1]) <= now && Number(parts[1]) > now - lifetime &&
      timingSafeEqual(Buffer.from(parts[3]), Buffer.from(sign('cookie:' + parts[1] + '.' + parts[2])))) {
    id = parts[2];
  } else {
    id = randomBytes(16).toString('hex');
    const value = now + '.' + id;
    store.set(sessionCookie(name, value + '.' + sign('cookie:' + value), lifetime));
  }
  const stamp = now + '.' + id;
  return { 'x-drapixai-auth-client': stamp + '.' + sign('auth-client-v1:' + stamp) };
}
