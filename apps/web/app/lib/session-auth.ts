import { noStoreJson } from './request-guard';
import { SERVER_API_BASE_URL } from '@/app/lib/server-env';
import { authClientHeaders } from './auth-client';

export async function postCredentials(endpoint: '/auth/login' | '/auth/register' | '/auth/register/request-otp' | '/auth/password-reset/request-otp' | '/auth/password-reset/confirm', payload: Record<string, unknown>) {
  return fetch(`${SERVER_API_BASE_URL}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...await authClientHeaders() },
    redirect: 'error',
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
}

export function retryHeaders(response: Response): Record<string, string> {
  const delay = response.headers.get('retry-after');
  return response.status === 429 && delay && /^\d{1,5}$/.test(delay) ? { 'Retry-After': delay } : {};
}

export function signInUnavailableResponse() {
  return noStoreJson(
    { error: 'Sign-in is temporarily unavailable. Please try again shortly.' },
    { status: 503, headers: { 'Retry-After': '1' } },
  );
}
