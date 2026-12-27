import { retryPendingRevocation } from '@/app/lib/logout';
import { cookies } from 'next/headers';
import { getToken } from 'next-auth/jwt';
import { NextRequest } from 'next/server';
import {
  createDashboardSessionToken,
  DASHBOARD_SESSION_COOKIE,
  dashboardRevocation,
  LEGACY_DASHBOARD_SESSION_COOKIE,
  DASHBOARD_SESSION_MAX_AGE_SECONDS,
  readDashboardSessionToken,
} from '@/app/lib/dashboard-session';
import { noStoreJson, rejectCrossOriginRequest } from '@/app/lib/request-guard';
import { clearSessionCookies, sessionCookie, retireLegacySessionCookie } from '@/app/lib/session-cookie';
import { readAccountTermsState } from '@/app/lib/account-terms-server';

export async function POST(request: NextRequest) {
  const csrfRejection = rejectCrossOriginRequest(request);
  if (csrfRejection) return csrfRejection;

  const cookieStore = await cookies();
  const pending = await retryPendingRevocation(cookieStore, dashboardRevocation);
  if (pending) return pending;

  const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET });
  const apiKey = typeof token?.apiKey === 'string' ? token.apiKey.trim() : '';
  if (!apiKey) {
    return noStoreJson({ error: 'OAUTH_DASHBOARD_SESSION_REQUIRED' }, { status: 401 });
  }

  const terms = await readAccountTermsState(apiKey);
  if (!terms.state) {
    if (terms.status === 401) {
      // A rejected OAuth key does not invalidate a different password session.
      const session = await readDashboardSessionToken(cookieStore.get(DASHBOARD_SESSION_COOKIE)?.value);
      if (session?.apiKey === apiKey) {
        clearSessionCookies(cookieStore, DASHBOARD_SESSION_COOKIE, LEGACY_DASHBOARD_SESSION_COOKIE);
      }
    }
    return noStoreJson({ error: 'OAUTH_DASHBOARD_SESSION_UNAVAILABLE' }, { status: terms.status });
  }
  if (!terms.state.accepted) return noStoreJson({ ok: true, termsRequired: true });
  cookieStore.set(sessionCookie(DASHBOARD_SESSION_COOKIE, await createDashboardSessionToken(apiKey), DASHBOARD_SESSION_MAX_AGE_SECONDS));
  retireLegacySessionCookie(cookieStore, LEGACY_DASHBOARD_SESSION_COOKIE);

  return noStoreJson({ ok: true, termsRequired: false });
}
