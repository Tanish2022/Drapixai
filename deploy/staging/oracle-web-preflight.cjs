// Node warns and continues when NODE_EXTRA_CA_CERTS is unreadable. Fail before
// Next.js listens instead. Never include environment values in diagnostics.
const { X509Certificate } = require('node:crypto');
const { readFileSync } = require('node:fs');
const env = process.env;
const api = 'https://staging-api.drapixai.com';
const web = 'https://staging.drapixai.com';
if (env.DRAPIXAI_API_URL !== api || env.NEXT_PUBLIC_API_BASE_URL !== api ||
    env.NEXTAUTH_URL !== web || env.NEXT_PUBLIC_WEB_BASE_URL !== web ||
    env.NODE_TLS_REJECT_UNAUTHORIZED !== '1' ||
    env.NODE_EXTRA_CA_CERTS !== '/run/drapixai-tls/backend-ca.pem') {
  throw Error('Oracle staging HTTPS configuration required');
}
if (env.DRAPIXAI_GOOGLE_AUTH_ENABLED !== '1' ||
    !/^\d+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(env.GOOGLE_CLIENT_ID || '') ||
    ['GOOGLE_CLIENT_SECRET', 'NEXTAUTH_SECRET', 'DRAPIXAI_AUTH_SYNC_TOKEN',
     'DRAPIXAI_DASHBOARD_PROXY_TOKEN'].some(k => !env[k]?.trim())) {
  throw Error('Incomplete Oracle staging web authentication profile');
}
try {
  const pem = readFileSync(env.NODE_EXTRA_CA_CERTS, 'utf8');
  const ca = new X509Certificate(pem);
  if (!ca.ca || Date.parse(ca.validFrom) > Date.now() || Date.parse(ca.validTo) <= Date.now()
      || !/^-----BEGIN CERTIFICATE-----[\sA-Za-z0-9+/=]+-----END CERTIFICATE-----$/.test(pem.trim())) {
    throw Error();
  }
} catch {
  throw Error('One valid public backend CA certificate required');
}
