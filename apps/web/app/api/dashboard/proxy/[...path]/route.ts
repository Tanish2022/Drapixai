import { cookies } from 'next/headers';
import { NextRequest } from 'next/server';
import { DASHBOARD_SESSION_COOKIE, LEGACY_DASHBOARD_SESSION_COOKIE, readDashboardSessionToken } from '@/app/lib/dashboard-session';
import { clearSessionCookies } from '@/app/lib/session-cookie';
import { SERVER_API_BASE_URL } from '@/app/lib/server-env';
import { fetchProxyResponse, noStoreJson, readLimitedProxyBody, rejectCrossOriginMutation } from '@/app/lib/request-guard';

type DashboardProxyContext = {
  params: Promise<{ path?: string[] }>;
};

const allowedSdkRoots = new Set(['garments', 'catalog', 'matches', 'result']);
const allowedShopifyActions = new Set(['link', 'link-preview', 'status', 'sync', 'disconnect', 'preparation', 'prepare']);
const allowedBillingActions = new Set(['checkout', 'portal']);
const dashboardProxyToken = (process.env.DRAPIXAI_DASHBOARD_PROXY_TOKEN || '').trim();

const isSafePath = (segments: string[]) =>
  segments.length > 0 &&
  segments.every((segment) => segment && segment !== '.' && segment !== '..' && !segment.includes('/'));

const isAllowedDashboardPath = (segments: string[], method: string) => {
  const [root, second, action] = segments;
  if (root === 'analytics') return true;
  if (root === 'account') return true;
  if (root === 'sdk' && second && allowedSdkRoots.has(second)) return true;
  if (root === 'shopify' && second && allowedShopifyActions.has(second)) return true;
  if (root === 'billing' && second && allowedBillingActions.has(second) && segments.length === 2) return true;
  if (root === 'billing' && second === 'metered') {
    return (method === 'GET' && segments.length === 2)
      || (method === 'POST' && segments.length === 3 && (action === 'enroll' || action === 'pay'));
  }
  if (root === 'billing' && second === 'razorpay' && segments.length === 3) {
    return (method === 'GET' && ['offers','trial-invoice','credits','pay-top-up'].includes(action))
      || (method === 'POST' && ['checkout','cancel','switch','top-up'].includes(action));
  }
  return false;
};

const buildApiUrl = (request: NextRequest, segments: string[]) => {
  const url = new URL(`${SERVER_API_BASE_URL}/${segments.map(encodeURIComponent).join('/')}`);
  request.nextUrl.searchParams.forEach((value, key) => {
    url.searchParams.append(key, value);
  });
  return url;
};

const proxyDashboardRequest = async (request: NextRequest, context: DashboardProxyContext) => {
  const { path = [] } = await context.params;
  if (!isSafePath(path) || !isAllowedDashboardPath(path, request.method)) {
    return noStoreJson({ error: 'INVALID_DASHBOARD_PROXY_PATH' }, { status: 400 });
  }

  const csrfRejection = rejectCrossOriginMutation(request);
  if (csrfRejection) return csrfRejection;

  const cookieStore = await cookies();
  const session = await readDashboardSessionToken(cookieStore.get(DASHBOARD_SESSION_COOKIE)?.value);
  if (!session) {
    return noStoreJson({ error: 'DASHBOARD_SESSION_REQUIRED' }, { status: 401 });
  }

  if (!dashboardProxyToken && process.env.NODE_ENV === 'production') {
    return noStoreJson({ error: 'DASHBOARD_PROXY_TOKEN_NOT_CONFIGURED' }, { status: 500 });
  }

  const headers = new Headers();
  headers.set('Authorization', `Bearer ${session.apiKey}`);
  if (dashboardProxyToken) headers.set('x-drapixai-dashboard-proxy-token', dashboardProxyToken);
  const contentType = request.headers.get('content-type');
  if (contentType) headers.set('Content-Type', contentType);
  const idempotencyKey = request.headers.get('idempotency-key');
  if (idempotencyKey) headers.set('Idempotency-Key', idempotencyKey);

  const bodyResult = await readLimitedProxyBody(request);
  if (bodyResult.rejection) return bodyResult.rejection;

  const upstream = await fetchProxyResponse(buildApiUrl(request, path), {
    method: request.method,
    headers,
    body: bodyResult.body,
    cache: 'no-store',
  }, request);
  if (upstream.status === 401) clearSessionCookies(cookieStore, DASHBOARD_SESSION_COOKIE, LEGACY_DASHBOARD_SESSION_COOKIE);

  return upstream;
};

export const GET = proxyDashboardRequest;
export const POST = proxyDashboardRequest;
export const DELETE = proxyDashboardRequest;
