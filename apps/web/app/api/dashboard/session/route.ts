import { retryPendingRevocation, finishLogout } from '@/app/lib/logout';
import { cookies } from 'next/headers';
import {
  createDashboardSessionToken,
  DASHBOARD_SESSION_COOKIE,
  dashboardRevocation,
  LEGACY_DASHBOARD_SESSION_COOKIE,
  DASHBOARD_SESSION_MAX_AGE_SECONDS,
  readDashboardSessionToken,
} from '@/app/lib/dashboard-session';
import { SERVER_API_BASE_URL } from '@/app/lib/server-env';
import { postCredentials, retryHeaders, signInUnavailableResponse } from '@/app/lib/session-auth';
import { noStoreJson, readSessionBody, rejectCrossOriginRequest } from '@/app/lib/request-guard';
import { sessionCookie, retireLegacySessionCookie, clearSessionCookies } from '@/app/lib/session-cookie';

const dashboardProxyToken = (process.env.DRAPIXAI_DASHBOARD_PROXY_TOKEN || '').trim();

const getDashboardValidationHeaders = (apiKey: string) => {
  const headers = new Headers();
  headers.set('Authorization', `Bearer ${apiKey}`);
  if (dashboardProxyToken) headers.set('x-drapixai-dashboard-proxy-token', dashboardProxyToken);
  return headers;
};

const persistDashboardCookie = async (apiKey: string) => {
  const cookieStore = await cookies();
  cookieStore.set(sessionCookie(DASHBOARD_SESSION_COOKIE, await createDashboardSessionToken(apiKey), DASHBOARD_SESSION_MAX_AGE_SECONDS));
  retireLegacySessionCookie(cookieStore, LEGACY_DASHBOARD_SESSION_COOKIE);
};

async function validateApiKeyAndStartSession(apiKey: string) {
  const unavailable = () => noStoreJson(
    { error: 'SESSION_VALIDATION_UNAVAILABLE' },
    { status: 503, headers: { 'Retry-After': '1' } },
  );
  if (!dashboardProxyToken && process.env.NODE_ENV === 'production') {
    return unavailable();
  }

  const response = await fetch(`${SERVER_API_BASE_URL}/analytics/identity`, {
    redirect: 'error',
    headers: getDashboardValidationHeaders(apiKey),
    signal: AbortSignal.timeout(10000),
    cache: 'no-store',
  }).catch(() => null);

  if (response?.status === 401 || response?.status === 403) {
    return noStoreJson({ error: 'INVALID_API_KEY' }, { status: 401 });
  }
  if (!response?.ok) return unavailable();

  await persistDashboardCookie(apiKey);
  return noStoreJson({ ok: true });
}

export async function GET(request: Request) {
  const csrfRejection = rejectCrossOriginRequest(request);
  if (csrfRejection) return csrfRejection;

  const cookieStore = await cookies();
  const session = await readDashboardSessionToken(cookieStore.get(DASHBOARD_SESSION_COOKIE)?.value);

  if (!session) {
    return noStoreJson({ error: 'UNAUTHORIZED' }, { status: 401 });
  }

  return noStoreJson({ ok: true });
}

export async function POST(request: Request) {
  const csrfRejection = rejectCrossOriginRequest(request);
  if (csrfRejection) return csrfRejection;

  const pending = await retryPendingRevocation(await cookies(), dashboardRevocation);
  if (pending) return pending;
  const { body, rejection } = await readSessionBody(request);
  if (rejection || !body) return rejection || noStoreJson({ error: 'INVALID_SESSION_REQUEST' }, { status: 400 });
  if (body.apiKey !== undefined && typeof body.apiKey !== 'string') {
    return noStoreJson({ error: 'INVALID_API_KEY_FORMAT' }, { status: 400 });
  }
  const directApiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  if (directApiKey) return validateApiKeyAndStartSession(directApiKey);

  if (body.mode !== 'login' && body.mode !== 'register') {
    return noStoreJson({ error: 'INVALID_MODE' }, { status: 400 });
  }
  return startPasswordSession(body, body.mode);
}

async function startPasswordSession(body: Record<string, unknown>, mode: 'login' | 'register') {
  const { email, password, companyName, selectedPlan, mobileNumber, otp, termsAcceptance } = body;
  const authResponse = mode === 'register'
    ? await postCredentials('/auth/register', {
        email, password, companyName, selectedPlan, mobileNumber, otp, termsAcceptance,
      })
    : await postCredentials('/auth/login', { email, password, issueNewKey: true,
        ...(typeof body.mfaCode === 'string' ? { mfaCode: body.mfaCode } : {}) });
  if (!authResponse) return signInUnavailableResponse();

  const authPayload = (await authResponse.json().catch(() => null)) as { apiKey?: string; error?: string; termsRequired?: boolean } | null;
  if (!authResponse.ok) {
    if (authResponse.status === 503) return signInUnavailableResponse();
    return noStoreJson({ error: authPayload?.error || 'AUTH_FAILED' }, { status: authResponse.status, headers: retryHeaders(authResponse) });
  }

  const apiKey = authPayload?.apiKey?.trim();
  if (!apiKey) {
    return noStoreJson({ error: 'API_KEY_NOT_ISSUED' }, { status: 500 });
  }

  await persistDashboardCookie(apiKey);
  return noStoreJson({ ok: true, termsRequired: authPayload?.termsRequired === true });
}

export async function DELETE(request: Request) {
  const csrfRejection = rejectCrossOriginRequest(request);
  if (csrfRejection) return csrfRejection;

  const cookieStore = await cookies();
  const session = await readDashboardSessionToken(cookieStore.get(DASHBOARD_SESSION_COOKIE)?.value);
  clearSessionCookies(cookieStore, DASHBOARD_SESSION_COOKIE, LEGACY_DASHBOARD_SESSION_COOKIE);
  return finishLogout(cookieStore, dashboardRevocation, session?.apiKey);
}
