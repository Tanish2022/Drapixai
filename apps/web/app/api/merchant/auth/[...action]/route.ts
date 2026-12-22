import { noStoreJson, readSessionBody, rejectCrossOriginRequest } from '@/app/lib/request-guard';
import { postCredentials, retryHeaders, signInUnavailableResponse } from '@/app/lib/session-auth';

export async function POST(request: Request, context: { params: Promise<{ action: string[] }> }) {
  const csrf = rejectCrossOriginRequest(request);
  if (csrf) return csrf;
  const action = (await context.params).action.join('/');
  const endpoint = '/auth/' + action;
  if (endpoint !== '/auth/register/request-otp' && endpoint !== '/auth/password-reset/request-otp' &&
      endpoint !== '/auth/password-reset/confirm') return noStoreJson({ error: 'NOT_FOUND' }, { status: 404 });
  const { body, rejection } = await readSessionBody(request);
  if (rejection || !body) return rejection || noStoreJson({ error: 'INVALID_SESSION_REQUEST' }, { status: 400 });
  const { email, otp, password } = body;
  const upstream = await postCredentials(endpoint, action === 'password-reset/confirm' ? { email, otp, password } : { email });
  if (!upstream || upstream.status >= 500) return signInUnavailableResponse();
  const result = await upstream.json().catch(() => null);
  if (upstream.ok && result?.ok === true) return noStoreJson({ ok: true });
  if (upstream.ok) return signInUnavailableResponse();
  const error = typeof result?.error === 'string' && /^[A-Z_]{1,80}$/.test(result.error) ? result.error : 'AUTH_FAILED';
  return noStoreJson({ error }, { status: upstream.status, headers: retryHeaders(upstream) });
}
