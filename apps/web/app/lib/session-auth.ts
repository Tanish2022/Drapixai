import { noStoreJson } from './request-guard';
import { SERVER_API_BASE_URL } from '@/app/lib/server-env';

export function postCredentials(endpoint: '/auth/login' | '/auth/register', payload: Record<string, unknown>) {
  return fetch(`${SERVER_API_BASE_URL}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
}

export function signInUnavailableResponse() {
  return noStoreJson(
    { error: 'Sign-in is temporarily unavailable. Please try again shortly.' },
    { status: 503, headers: { 'Retry-After': '1' } },
  );
}
