import { cookies } from 'next/headers';
import { getToken } from 'next-auth/jwt';
import { NextRequest } from 'next/server';
import { ADMIN_SESSION_COOKIE, readAdminSessionToken } from '@/app/lib/admin-session';
import { createDashboardSessionToken, DASHBOARD_REVOCATION_COOKIE, DASHBOARD_SESSION_COOKIE, LEGACY_DASHBOARD_SESSION_COOKIE, DASHBOARD_SESSION_MAX_AGE_SECONDS, readDashboardSessionToken } from '@/app/lib/dashboard-session';
import { accountTermsHeaders, readAccountTermsState } from '@/app/lib/account-terms-server';
import { noStoreJson, readLimitedProxyBody, rejectCrossOriginRequest } from '@/app/lib/request-guard';
import { SERVER_API_BASE_URL } from '@/app/lib/server-env';
import { clearSessionCookies, sessionCookie, retireLegacySessionCookie } from '@/app/lib/session-cookie';

const oauthKey = async (request: NextRequest) => {
  const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET });
  return typeof token?.apiKey === 'string' ? token.apiKey.trim() : '';
};

async function forwardTerms(apiKey: string, method: string, body?: ArrayBuffer) {
  if (method !== 'POST') {
    const { state, status } = await readAccountTermsState(apiKey);
    return { status, accepted: state?.accepted, payload: state || { error: 'TERMS_STATUS_UNAVAILABLE' } };
  }
  const headers = accountTermsHeaders(apiKey);
  headers.set('Content-Type', 'application/json');
  const response = await fetch(`${SERVER_API_BASE_URL}/auth/terms`, {
    redirect: 'error',
    method: 'POST', headers, body, cache: 'no-store', signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  if (response?.ok) return { status: 200, accepted: true, payload: { ok: true } };
  const payload = await response?.json().catch(() => null);
  const allowed = ['TERMS_ACCEPTANCE_REQUIRED', 'INVALID_TERMS_ACCEPTANCE', 'TERMS_VERSION_CHANGED', 'ACCOUNT_SESSION_REQUIRED'];
  const error = allowed.includes(payload?.error) ? payload.error : 'TERMS_ACCEPTANCE_UNAVAILABLE';
  return { status: response && [400, 401, 429].includes(response.status) ? response.status : 503, accepted: false, payload: { error } };
}

async function handleTerms(request: NextRequest) {
  const rejection = rejectCrossOriginRequest(request);
  if (rejection) return rejection;
  const store = await cookies();
  const operator = request.nextUrl.searchParams.get('scope') === 'admin';
  if (!operator && store.has(DASHBOARD_REVOCATION_COOKIE)) {
    // Only the sign-in bridge may finish a pending logout. Never use a JWT around it.
    return noStoreJson({ error: 'DASHBOARD_REVOCATION_PENDING' }, { status: 401 });
  }
  const session = operator
    ? await readAdminSessionToken(store.get(ADMIN_SESSION_COOKIE)?.value)
    : await readDashboardSessionToken(store.get(DASHBOARD_SESSION_COOKIE)?.value);
  let apiKey = session?.apiKey || (operator ? '' : await oauthKey(request));
  const unauthorized = () => {
    if (!operator && (store.has(DASHBOARD_SESSION_COOKIE) || store.has(LEGACY_DASHBOARD_SESSION_COOKIE))) {
      clearSessionCookies(store, DASHBOARD_SESSION_COOKIE, LEGACY_DASHBOARD_SESSION_COOKIE);
    }
    return noStoreJson({ error: 'ACCOUNT_SESSION_REQUIRED' }, { status: 401 });
  };
  if (!apiKey) return unauthorized();
  const limited = await readLimitedProxyBody(request, 2048);
  if (limited.rejection) return limited.rejection;
  let result = await forwardTerms(apiKey, request.method, limited.body);
  // Google can rotate the backend key before the browser replaces its encrypted
  // cookie. Only a definitive rejection permits one retry with a different key.
  if (!operator && session && result.status === 401) {
    const fresh = await oauthKey(request);
    if (fresh && fresh !== apiKey) {
      apiKey = fresh;
      result = await forwardTerms(apiKey, request.method, limited.body);
    }
  }
  if (result.status === 401) return unauthorized();
  if (!operator && result.accepted && (request.method === 'POST' || apiKey !== session?.apiKey)) {
    store.set(sessionCookie(DASHBOARD_SESSION_COOKIE, await createDashboardSessionToken(apiKey), DASHBOARD_SESSION_MAX_AGE_SECONDS));
    retireLegacySessionCookie(store, LEGACY_DASHBOARD_SESSION_COOKIE);
  }
  return noStoreJson(result.payload, { status: result.status });
}

export { handleTerms as GET, handleTerms as POST };
