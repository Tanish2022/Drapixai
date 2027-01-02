import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { ADMIN_SESSION_COOKIE, readAdminSessionToken } from '@/app/lib/admin-session';
import { DASHBOARD_SESSION_COOKIE, readDashboardSessionToken } from '@/app/lib/dashboard-session';
import { getToken } from 'next-auth/jwt';
import { readAccountTermsState } from '@/app/lib/account-terms-server';
import archivedTerms from '../api/src/legal/terms-2026-10-19.json';
import octoberTerms from '../api/src/legal/terms-2026-10-21.json';
import currentTerms from '../api/src/legal/terms-2026-12-08.json';
import discoveryPolicy from '@/app/lib/discovery-policy.cjs';
import { discoveryPage } from '@/app/lib/discovery-pages';

const parseAllowedOrigins = (value: string) => value
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter((origin) => /^https:\/\//i.test(origin) || (process.env.NODE_ENV !== 'production' && /^http:\/\//i.test(origin)));

const buildContentSecurityPolicy = (nonce: string, pathname: string) => {
  const connectSources = [
    "'self'",
    process.env.NEXT_PUBLIC_WEB_BASE_URL || '',
    process.env.NEXT_PUBLIC_API_BASE_URL || '',
    ...parseAllowedOrigins(process.env.DRAPIXAI_WEB_CSP_CONNECT_SRC || process.env.NEXT_PUBLIC_CSP_CONNECT_SRC || ''),
  ].filter(Boolean);
  const demoVideoUrl = String(process.env.NEXT_PUBLIC_DEMO_VIDEO_URL || '').trim();
  const frameSources = ["'self'", 'https://www.youtube.com', 'https://youtube.com', 'https://www.youtube-nocookie.com', 'https://player.vimeo.com'];
  const mediaSources = ["'self'", 'blob:', 'data:', 'https:'];
  try {
    if (demoVideoUrl) {
      frameSources.push(new URL(demoVideoUrl).origin);
      mediaSources.push(new URL(demoVideoUrl).origin);
    }
  } catch {
    // Optional malformed media URLs are ignored by the policy builder.
  }
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${process.env.NODE_ENV === 'production' ? '' : " 'unsafe-eval'"}`,
    `style-src 'self' 'nonce-${nonce}'`,
    "style-src-attr 'none'",
    "img-src 'self' data: blob: https:",
    `connect-src ${[...new Set(connectSources)].join(' ')}`,
    `media-src ${[...new Set(mediaSources)].join(' ')}`,
    `frame-src ${[...new Set(frameSources)].join(' ')}`,
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    pathname === '/subscription/top-up' ? "form-action https://api.razorpay.com/v1/checkout/embedded" : "form-action 'self'",
    "frame-ancestors 'none'",
    ...(process.env.NODE_ENV === 'production' ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
};

const isAdminRoute = (pathname: string) => pathname === '/admin' || pathname.startsWith('/admin/');

const withCsp = (response: NextResponse, policy: string, pathname: string) => {
  response.headers.set('Content-Security-Policy', policy);
  // Apply before returning redirects and access errors as well as rendered pages.
  if (isAdminRoute(pathname) || pathname === '/admin-access' || pathname === '/admin-access/') {
    response.headers.set('Cache-Control', 'no-store, private');
    response.headers.set('Pragma', 'no-cache');
  }
  if (!discoveryPolicy.publicIndexingEnabled() || !discoveryPage(pathname)) {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }
  return response;
};

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const nonce = btoa(crypto.randomUUID());
  const policy = buildContentSecurityPolicy(nonce, pathname);
  if ((pathname === '/auth/register' || pathname === '/auth/register/') && discoveryPolicy.waitlistActive()) {
    return withCsp(new NextResponse('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Join the waitlist | DrapixAI</title></head><body><main><h1>Registration is paused</h1><p><a href="/contact">Contact us to join the waitlist</a></p><p>Already a merchant? <a href="/auth/login">Sign in</a></p></main></body></html>', {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store, private' },
    }), policy, pathname);
  }
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-nonce', nonce);
  // Metadata must use the actual route, never a caller-supplied path or query.
  requestHeaders.set('x-drapixai-pathname', pathname);
  requestHeaders.set('Content-Security-Policy', policy);
  // Reject unknown versions before rendering starts. A streamed notFound()
  // response can otherwise keep HTTP 200 even though its body is an error page.
  if (pathname.startsWith('/terms/') && ![archivedTerms.version, octoberTerms.version, currentTerms.version].includes(pathname.slice('/terms/'.length).replace(/\/$/, ''))) {
    return withCsp(new NextResponse('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Terms version not found | DrapixAI</title></head><body><main><h1>Terms version not found</h1><p>This terms version is not available.</p><p><a href="/terms">Read the current terms</a></p><p><a href="/contact">Contact support</a></p></main></body></html>', {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' },
    }), policy, pathname);
  }
  const isProtectedAdminRoute = isAdminRoute(pathname);
  const isProtectedMerchantRoute = ['/onboarding', '/dashboard', '/settings', '/subscription', '/sdk-install', '/shopify/connect']
    .some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`));
  let accountKey = '';
  if (isProtectedAdminRoute) {
    accountKey = (await readAdminSessionToken(req.cookies.get(ADMIN_SESSION_COOKIE)?.value))?.apiKey || '';
  }
  if (isProtectedMerchantRoute) {
    accountKey = (await readDashboardSessionToken(req.cookies.get(DASHBOARD_SESSION_COOKIE)?.value))?.apiKey || '';
    if (!accountKey) {
      const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
      accountKey = typeof token?.apiKey === 'string' ? token.apiKey.trim() : '';
    }
  }
  if (isProtectedAdminRoute || isProtectedMerchantRoute) {
    const terms = accountKey ? await readAccountTermsState(accountKey) : null;
    if (!accountKey || terms?.status === 401) {
      const url = req.nextUrl.clone();
      url.pathname = isProtectedAdminRoute ? '/admin-access' : '/auth/login';
      url.search = '';
      url.searchParams.set('next', `${pathname}${req.nextUrl.search}`);
      return withCsp(NextResponse.redirect(url), policy, pathname);
    }
    if (!terms?.state) return withCsp(new NextResponse('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Account access temporarily unavailable | DrapixAI</title></head><body><main><h1>Account access is temporarily unavailable</h1><p>We could not check your account right now. This does not mean your password is incorrect.</p><p><a href="">Try loading again</a></p><p><a href="/status">Check service status</a></p><p><a href="/contact">Contact support</a></p></main></body></html>', {
      status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '5', 'Content-Type': 'text/html; charset=utf-8' },
    }), policy, pathname);
    if (!terms.state.accepted) {
      const url = req.nextUrl.clone();
      url.pathname = '/auth/terms'; url.search = '';
      if (isProtectedAdminRoute) url.searchParams.set('scope', 'admin');
      url.searchParams.set('next', `${pathname}${req.nextUrl.search}`);
      return withCsp(NextResponse.redirect(url), policy, pathname);
    }
  }

  return withCsp(NextResponse.next({ request: { headers: requestHeaders } }), policy, pathname);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff|woff2)$).*)'],
};
