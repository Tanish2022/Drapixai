// One synthetic SKU in an isolated proof database. Stdout is a secret file descriptor.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const sku = 'DRX-QA-TEAL-01';
const garmentSha256 = '0b39878f7375e85f8da4afc7e2a253dd982d7681b53537d4230229f2a9e8741c';
const cacheVersion = 'fashn-v15-stock-upper-v1-1024x1365';
const merchantEmail = 'buyer@merchant.test';
const operatorEmail = 'operator@merchant.test';
const api = 'http://api:8000';
const env = process.env;

function requireCondition(value, code) {
  if (!value) throw new Error(code);
}

// The proof operator has a fresh authenticator belonging only to this fixture.
function totp(value) {
  requireCondition(/^[A-Z2-7]{16,128}$/.test(value), 'PROOF_TOTP_CONFIG');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...value].map(char => alphabet.indexOf(char).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map(byte => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const digest = createHmac('sha1', key).update(counter).digest();
  const number = digest.readUInt32BE(digest.at(-1) & 15) & 0x7fffffff;
  return String(number % 1000000).padStart(6, '0');
}

async function post(path, body, session) {
  const headers = {};
  if (session) {
    headers.authorization = 'Bearer ' + session;
    headers['x-drapixai-dashboard-proxy-token'] = env.DRAPIXAI_DASHBOARD_PROXY_TOKEN;
  }
  const multipart = body instanceof FormData;
  if (!multipart) headers['content-type'] = 'application/json';
  const response = await fetch(api + path, {
    method: 'POST', headers, body: multipart ? body : JSON.stringify(body),
    redirect: 'error', signal: AbortSignal.timeout(180000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = /^[A-Z_0-9]{1,80}$/.test(data.error || '') ? data.error : 'REQUEST_REJECTED';
    throw new Error('FIXTURE ' + path + ' HTTP ' + response.status + ' ' + code);
  }
  return data;
}

async function main() {
  const project = env.DRAPIXAI_PRIVATE_FASHN_PROOF_ID;
  requireCondition(!process.stdout.isTTY && env.DRAPIXAI_PRIVATE_FASHN_PROOF === '1'
    && /^drapix-fashn-proof-[a-f0-9]{12}$/.test(project || '')
    && env.NODE_ENV === 'production' && env.DRAPIXAI_API_ENVIRONMENT === 'sandbox'
    && env.DRAPIXAI_DISABLE_STAGING_MAIL === '1'
    && env.DRAPIXAI_RAZORPAY_BILLING_ENABLED !== '1' && env.DRAPIXAI_STRIPE_BILLING_ENABLED !== '1'
    && env.DRAPIXAI_SECRETS_PROVIDER === 'mounted-file' && env.DRAPIXAI_ADMIN_EMAIL === operatorEmail
    && env.DRAPIXAI_GARMENT_APPROVAL_REQUIRED === '1' && env.DRAPIXAI_GARMENT_CACHE_VERSION === cacheVersion,
  'PROOF_ENVIRONMENT_REQUIRED');
  const require = createRequire('/app/apps/api/package.json');
  await require('./dist/lib/external-secrets.js').loadExternalSecrets();
  const url = new URL(env.DATABASE_URL);
  requireCondition(url.hostname === 'postgres' && url.pathname === '/drapixai_staging'
    && url.username === 'drapixai_staging_api', 'PROOF_DATABASE_REQUIRED');
  const bytes = await readFile('/proof-assets/garment.png');
  requireCondition(createHash('sha256').update(bytes).digest('hex') === garmentSha256, 'FIXTURE_GARMENT_CHANGED');
  const { PrismaClient } = require('@prisma/client');
  const { hashPassword } = require('./dist/lib/password-hash.js');
  const { CURRENT_TERMS, recordAccountTermsAcceptance } = require('./dist/lib/account-terms.js');
  const { issueApiKeyForUser, hashApiKey } = require('./dist/lib/api-key-auth.js');
  const db = new PrismaClient();
  const sessions = [];
  try {
    const marks = await db.$queryRaw`SELECT proof_id, current_database() AS db, current_user AS role FROM public.drapix_fashn_proof_marker`;
    requireCondition(marks.length === 1 && marks[0].proof_id === project && marks[0].db === 'drapixai_staging'
      && marks[0].role === 'drapixai_staging_api', 'DISPOSABLE_DATABASE_MARKER_MISMATCH');
    const foreign = await db.user.count({ where: { OR: [
      { email: { notIn: [merchantEmail, operatorEmail] } }, { companyName: null }, { companyName: { not: project } },
    ] } });
    requireCondition(foreign === 0, 'NON_FIXTURE_CUSTOMER_PRESENT');
    const actors = [];
    for (const [email, role] of [[merchantEmail, 'brand_admin'], [operatorEmail, 'system_admin']]) {
      const password = randomBytes(32).toString('base64url') + 'aA3!';
      const passwordHash = await hashPassword(password);
      const now = new Date();
      const actor = await db.$transaction(async tx => {
        const account = await tx.user.upsert({ where: { email }, update: { passwordHash },
          create: { email, role, passwordHash, companyName: project, emailVerifiedAt: now,
            storeVerifiedAt: role === 'brand_admin' ? now : null,
            trialExpiresAt: new Date(now.getTime() + 86400000) } });
        requireCondition(account.role === role && account.companyName === project, 'FIXTURE_ACTOR_MISMATCH');
        await recordAccountTermsAcceptance(tx, account.id, { accepted: true, version: CURRENT_TERMS.version,
          documentHash: CURRENT_TERMS.documentHash }, 'authenticated_account');
        return account;
      });
      actors.push({ ...actor, password });
    }
    const [merchant, operator] = actors;
    await db.catalogProduct.upsert({ where: { userId_productId: { userId: merchant.id, productId: sku } },
      update: {}, create: { userId: merchant.id, productId: sku, productName: 'Teal poplin shirt',
        category: 'Shirts', garmentType: 'upper', source: 'synthetic-private-fixture' } });
    const brandSession = (await post('/auth/login', { email: merchant.email, password: merchant.password })).apiKey;
    requireCondition(brandSession, 'FIXTURE_MERCHANT_LOGIN_FAILED');
    sessions.push(brandSession);
    const form = new FormData();
    form.set('garment_id', sku);
    form.set('category', 'Shirts');
    form.set('product_name', 'Teal poplin shirt');
    form.set('garment_type', 'upper');
    form.set('cloth_image', new Blob([bytes], { type: 'image/png' }), 'teal-poplin.png');
    const prepared = await post('/sdk/garments', form, brandSession);
    requireCondition(prepared.status === 'pending' && prepared.garmentId === sku
      && prepared.cacheKey?.startsWith(cacheVersion + ':'), 'FIXTURE_PREPARATION_MISMATCH');
    const garment = await db.garment.findUniqueOrThrow({ where: { userId_garmentId: { userId: merchant.id, garmentId: sku } } });
    requireCondition(garment.originalHash === garmentSha256 && garment.cacheKey === prepared.cacheKey
      && garment.originalUrl?.startsWith('s3://') && garment.thumbnailUrl?.startsWith('s3://'), 'FIXTURE_STORAGE_MISMATCH');
    const operatorLogin = await post('/auth/login', { email: operator.email, password: operator.password,
      sessionPurpose: 'admin', mfaCode: totp(env.DRAPIXAI_ADMIN_TOTP_SECRET) });
    requireCondition(operatorLogin.adminAuthorized && operatorLogin.apiKey, 'FIXTURE_OPERATOR_LOGIN_FAILED');
    sessions.push(operatorLogin.apiKey);
    const approval = await post('/admin/garments/' + garment.id + '/approve', {}, operatorLogin.apiKey);
    requireCondition(approval.status === 'ready' && approval.id === garment.id, 'FIXTURE_APPROVAL_FAILED');
    const match = await post('/sdk/matches/' + sku + '/confirm', { productId: sku }, brandSession);
    requireCondition(match.status === 'confirmed' && match.productId === sku, 'FIXTURE_CONFIRMATION_FAILED');
    const key = await issueApiKeyForUser(db, merchant.id, { kind: 'manual', scopes: ['storefront:tryon'],
      label: 'Single internal proof storefront', domainWhitelist: 'merchant.test',
      expiresAt: new Date(Date.now() + 3600000) });
    console.error('Prepared, approved and mapped ' + sku + ' for the private test storefront.');
    process.stdout.write(key + '\n');
  } finally {
    try {
      if (sessions.length) await db.apiKey.updateMany({ where: { kind: 'dashboard', keyHash: { in: sessions.map(hashApiKey) } },
        data: { isActive: false, revokedAt: new Date() } });
    } finally { await db.$disconnect(); }
  }
}

main().catch(error => {
  // Database and request library exceptions can contain URLs or credential material.
  const message = String(error?.message || '');
  console.error(/^(?:[A-Z_]+|FIXTURE \/[A-Za-z0-9\/-]+ HTTP [0-9]+ [A-Z_0-9]+)$/.test(message)
    ? message : 'FIXTURE_ENROLLMENT_FAILED');
  process.exitCode = 1;
});
