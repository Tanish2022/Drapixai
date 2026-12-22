import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import type { Prisma, PrismaClient, SecurityAuditLog } from '@prisma/client';
import { NEON_ISOLATED, NEON_STAGING, normalizeNeonStagingUrl, stagingService, type StagingService } from '../lib/neon-staging';
import { verifiedStagingClient } from '../lib/staging-runtime';
import { checkStagingContinuity, requireStagingContinuity } from '../lib/staging-continuity';
import { appendSecurityAuditInTransaction, verifySecurityAuditChain } from '../lib/audit-log';

const random = () => crypto.randomBytes(32).toString('hex');
const audit1 = random(), audit2 = random(), key1 = random(), key2 = random();
const seed = 'A'.repeat(32);
function fixture(userId: number, key: string) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv);
  cipher.setAAD(Buffer.from('merchant-mfa-secret:' + userId));
  const bytes = Buffer.concat([cipher.update(seed), cipher.final()]);
  return { userId, user: { merchantMfaEnabled: true },
    secretCipher: Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString('base64url') };
}

async function run() {
  const entries: SecurityAuditLog[] = [];
  const factors = [fixture(1, key1), fixture(2, key2)];
  const target = { db: NEON_STAGING.database, role: NEON_STAGING.runtimeRole, branch: NEON_STAGING.branchId, readonly: 'on', isolation:'repeatable read' };
  const writer = {
    $queryRaw: async () => [{ acquired: true }],
    securityAuditLog: {
      findFirst: async () => entries[entries.length - 1],
      create: async ({ data }: { data: SecurityAuditLog }) => entries.push({ ...data, id: entries.length + 1 }),
    },
  } as unknown as Prisma.TransactionClient;
  const reader = {
    $executeRawUnsafe: async (sql: string) => assert.equal(sql, 'SET TRANSACTION READ ONLY'),
    $queryRaw: async () => [target],
    securityAuditLog: { count: async () => entries.length, findMany: async () => entries },
    user: { count: async () => factors.length },
    merchantAuthenticator: { findMany: async () => factors },
  } as unknown as Prisma.TransactionClient;
  const env = process.env;
  // Reproduce the former OTP harness importing the application database
  // directly with a per-process key. No real profile or database connection.
  delete env.DRAPIXAI_REQUIRE_NEON_STAGING;
  env.DRAPIXAI_AUDIT_LOG_SECRET = random();
  const pooled = NEON_STAGING.host.replace('.ap-', '-pooler.ap-');
  const logout = { actorRole: 'brand_admin', action: 'auth.logout.succeeded', targetType: 'api_key', targetId: 123 };
  for (const host of [pooled, NEON_STAGING.host, pooled.toUpperCase() + '.']) {
    env.DATABASE_URL = `postgresql://${NEON_STAGING.runtimeRole}:synthetic@${host}/${NEON_STAGING.database}?sslmode=require`;
    assert.throws(() => require('../lib/prisma'), /STAGING_PREFLIGHT_REQUIRED/);
    await assert.rejects(appendSecurityAuditInTransaction(writer, logout), /STAGING_PREFLIGHT_REQUIRED/);
  }
  env.DRAPIXAI_REQUIRE_NEON_STAGING = '1';
  assert.throws(verifiedStagingClient, /STAGING_PREFLIGHT_REQUIRED/);
  assert.equal(entries.length, 0);
  delete env.DRAPIXAI_REQUIRE_NEON_STAGING;
  const isolatedUrl = `postgresql://${NEON_ISOLATED.runtimeRole}:synthetic@${pooled}/${NEON_ISOLATED.database}?sslmode=require`;
  env.DATABASE_URL = isolatedUrl;
  assert.throws(verifiedStagingClient, /STAGING_PREFLIGHT_REQUIRED/);
  await assert.rejects(appendSecurityAuditInTransaction(writer, logout), /STAGING_PREFLIGHT_REQUIRED/);
  assert.equal(entries.length, 0);
  const sandbox = {
    DATABASE_URL: isolatedUrl, DRAPIXAI_API_ENVIRONMENT: 'sandbox', DRAPIXAI_TRYON_INTAKE_ENABLED: '0',
    DRAPIXAI_STRIPE_BILLING_ENABLED: '0', DRAPIXAI_RAZORPAY_BILLING_ENABLED: '0',
  };
  const isolated = 'isolated-api-service';
  assert.equal(stagingService(sandbox), isolated);
  const integration = { ...sandbox, DRAPIXAI_NEON_INTEGRATION: '1', DRAPIXAI_REQUIRE_NEON_STAGING: '0',
    DRAPIXAI_PUBLIC_API_BASE_URL: 'https://api.example.invalid', DRAPIXAI_WEB_BASE_URL: 'https://web.example.invalid',
    DRAPIXAI_CORS_ORIGINS: 'https://web.example.invalid', DRAPIXAI_METERED_API_ENABLED: '0',
    DRAPIXAI_TRIAL_VERSION: 'public-v1', DRAPIXAI_PUBLIC_REGISTRATION_ENABLED: '0', DRAPIXAI_PUBLIC_ENROLLMENT_ENABLED: '0',
    DRAPIXAI_SHOPIFY_ENABLED: '1', DRAPIXAI_SHOPIFY_AUTO_PREPARE: '0', DRAPIXAI_SHOPIFY_DEV_STORE: 'fixture.myshopify.com',
    DRAPIXAI_DISABLE_STAGING_MAIL: '1', DRAPIXAI_ALLOW_LOCAL_STORAGE_FALLBACK: '0',
    DRAPIXAI_STRIPE_LIVE_MODE: '0', DRAPIXAI_STRIPE_BILLING_ENABLED: '1', DRAPIXAI_STRIPE_SECRET_KEY: 'sk_test_' + 'x'.repeat(40),
    DRAPIXAI_RAZORPAY_BILLING_ENABLED: '1', DRAPIXAI_RAZORPAY_KEY_ID: 'rzp_test_SyntheticOnly',
    AWS_REGION: 'ap-south-1', DRAPIXAI_AWS_USE_WORKLOAD_IDENTITY: '1', DRAPIXAI_STAGING_S3_SESSION_FILE: '/run/drapixai-aws/session.json',
    DRAPIXAI_S3_SERVER_SIDE_ENCRYPTION: 'aws:kms', DRAPIXAI_S3_KMS_KEY_ID: 'arn:aws:kms:ap-south-1:000000000000:key/mrk-' + 'a'.repeat(32) };
  assert.equal(stagingService(integration), isolated);
  for (const [field, value] of Object.entries(integration)) {
    assert.throws(() => stagingService({ ...integration, [field]: value === '0' ? '1' : '' }), field);
  }
  for (const override of [{ DATABASE_URL: isolatedUrl.replace(NEON_ISOLATED.database, NEON_STAGING.database) },
    { DRAPIXAI_STRIPE_SECRET_KEY: 'sk_live_' + 'x'.repeat(40) }, { DRAPIXAI_RAZORPAY_KEY_ID: 'rzp_live_SyntheticOnly' },
    { DRAPIXAI_WEB_BASE_URL: 'http://web.example.invalid' }, { S3_ENDPOINT: 'https://example.invalid' },
    { DRAPIXAI_S3_SERVER_SIDE_ENCRYPTION: 'AES256' }, { DRAPIXAI_SHOPIFY_DEV_STORE: 'example.invalid' }]) {
    assert.throws(() => stagingService({ ...integration, ...override }));
  }
  console.log('PASS isolated integration requires the sandbox, test keys, HTTPS, one development store and staging KMS');
  assert.equal(stagingService({ ...sandbox, DRAPIXAI_REQUIRE_NEON_STAGING: '1' }), 'api-service');
  for (const field of ['DRAPIXAI_API_ENVIRONMENT', 'DRAPIXAI_TRYON_INTAKE_ENABLED', 'DRAPIXAI_STRIPE_BILLING_ENABLED',
    'DRAPIXAI_RAZORPAY_BILLING_ENABLED', 'DRAPIXAI_STRIPE_LIVE_MODE']) {
    assert.throws(() => stagingService({ ...sandbox, [field]: '1' }), /ISOLATED_STAGING_SANDBOX_REQUIRED/);
  }
  for (const kind of ['migration', 'runtime', 'api-service'] as const) {
    assert.throws(() => normalizeNeonStagingUrl(isolatedUrl, kind), /NEON_STAGING_TARGET_OR_TLS_INVALID/);
  }
  for (const wrong of [isolatedUrl.replace(NEON_ISOLATED.runtimeRole, NEON_STAGING.runtimeRole),
    isolatedUrl.replace('/' + NEON_ISOLATED.database, '/' + NEON_STAGING.database),
    isolatedUrl.replace(pooled, NEON_STAGING.host), isolatedUrl.replace('require', 'disable')]) {
    assert.throws(() => normalizeNeonStagingUrl(wrong, isolated), /NEON_STAGING_TARGET_OR_TLS_INVALID/);
  }
  const params = new URL(normalizeNeonStagingUrl(isolatedUrl, isolated)).searchParams;
  assert.equal(params.get('connection_limit'), '4');
  assert.equal(params.get('sslaccept'), 'strict');
  env.DATABASE_URL = 'postgresql://127.0.0.1:1/disposable';
  assert.equal(verifiedStagingClient(), undefined);
  delete env.DRAPIXAI_AUDIT_LOG_PREVIOUS_SECRETS;
  delete env.DRAPIXAI_MERCHANT_MFA_PREVIOUS_KEY;
  env.DRAPIXAI_MERCHANT_MFA_KEY = key2;
  env.DRAPIXAI_AUDIT_LOG_SECRET = audit1;
  const inspect = () => checkStagingContinuity(reader);
  const start = (service: StagingService = 'api-service') => requireStagingContinuity({
    async $transaction(check: typeof checkStagingContinuity, options: unknown) {
      assert.deepEqual(options, { isolationLevel: 'RepeatableRead', timeout: 30_000 });
      return check(reader);
    },
  } as unknown as Pick<PrismaClient, '$transaction'>, service);
  assert.equal((await inspect()).continuityPassed, false);
  for (let i = 0; i < 755; i++) {
    if (i === 300) env.DRAPIXAI_AUDIT_LOG_SECRET = audit2;
    await appendSecurityAuditInTransaction(writer, { actorRole: 'system', action: 'fixture', metadata: { n: i } });
  }
  const missing = await inspect();
  assert.equal(missing.audit.unverified, 300);
  assert.equal(missing.audit.firstInvalidEntryId, 1);
  assert.equal(missing.mfa.readable, 1);
  assert.equal(missing.continuityPassed, false);
  await assert.rejects(start, /STAGING_AUDIT_CONTINUITY_FAILED/);
  env.DRAPIXAI_AUDIT_LOG_PREVIOUS_SECRETS = [random(), audit1].join(',');
  await assert.rejects(start, /STAGING_MFA_CONTINUITY_FAILED/);
  env.DRAPIXAI_MERCHANT_MFA_PREVIOUS_KEY = key1;
  await start();
  const tail = entries.pop()!;
  await assert.rejects(start, /STAGING_AUDIT_CONTINUITY_FAILED/);
  entries.push(tail);
  const saved = JSON.stringify({ entries, factors });
  const verified = await inspect();
  assert.equal(verified.continuityPassed, true);
  assert.equal(verified.audit.firstInvalidEntryId, null);
  assert.equal(JSON.stringify({ entries, factors }) === saved, true);
  for (const secret of [key1, key2, audit1, audit2, seed, factors[0].secretCipher, entries[0].entryHash]) {
    assert.equal(JSON.stringify(verified).includes(secret), false);
  }
  delete env.DRAPIXAI_MERCHANT_MFA_KEY;
  assert.equal((await inspect()).continuityPassed, false);
  env.DRAPIXAI_MERCHANT_MFA_KEY = key2;
  factors[0].userId = 3;
  assert.equal((await inspect()).mfa.readable, 1);
  factors[0].userId = 1;
  factors[1].user.merchantMfaEnabled = false;
  assert.equal((await inspect()).mfa.passed, false);
  factors[1].user.merchantMfaEnabled = true;
  await assert.rejects(start(isolated), /STAGING_CONTINUITY_CHECK_UNAVAILABLE/);
  const original = { ...target };
  Object.assign(target, { db: NEON_ISOLATED.database, role: NEON_ISOLATED.runtimeRole });
  await assert.rejects(start(), /STAGING_CONTINUITY_CHECK_UNAVAILABLE/);
  await assert.rejects(start(isolated), /STAGING_MFA_CONTINUITY_FAILED/);
  for (let id = 3; id <= 8; id++) factors.push(fixture(id, key2));
  delete env.DRAPIXAI_ISOLATED_AUDIT_CHECKPOINT;
  const suffix = entries.splice(242);
  await start(isolated);
  const last = entries.pop()!;
  await assert.rejects(start(isolated), /STAGING_AUDIT_CONTINUITY_FAILED/);
  entries.push(last);
  const inspectIsolated = () => checkStagingContinuity(reader,isolated);
  const baseline = await inspectIsolated();
  assert.equal(baseline.audit.verified,242);
  assert.equal(baseline.mfa.readable,8);
  assert.ok(baseline.audit.checkpoint);
  env.DRAPIXAI_ISOLATED_AUDIT_CHECKPOINT = baseline.audit.checkpoint;
  entries.push(...suffix.splice(0,3));
  await start(isolated);
  const advanced = await inspectIsolated();
  assert.equal(advanced.audit.anchorMatched,true);
  assert.equal(advanced.audit.verified,245);
  assert.ok(advanced.audit.checkpoint);
  console.log('PASS 242-row floor, signed growth and eight readable, aligned factors');
  // First isolate link, encoding and signature validation from the optional anchor.
  delete env.DRAPIXAI_ISOLATED_AUDIT_CHECKPOINT;
  const rejectAudit = () => assert.rejects(start(isolated), /STAGING_AUDIT_CONTINUITY_FAILED/);
  const [removed] = entries.splice(12,1);
  assert.equal((await inspectIsolated()).audit.linkBreaks,1);
  await rejectAudit();
  entries.splice(12,0,removed);
  const originalRow = {...entries[12]};
  for (const mutation of [{action:'tampered'}, {entryHash:'malformed'}, {entryHash:'0'.repeat(64)},
    {previousHash:'a'.repeat(64)}]) {
    Object.assign(entries[12],mutation);
    await rejectAudit();
    Object.assign(entries[12],originalRow);
  }
  const end = entries[entries.length-1];
  const signed = end.entryHash;
  end.entryHash = 'f'.repeat(64);
  const invalidTail = await inspectIsolated();
  assert.equal(invalidTail.audit.linkBreaks,0);
  assert.equal(invalidTail.audit.unverified,1);
  assert.equal(invalidTail.audit.checkpoint,undefined);
  await rejectAudit();
  end.entryHash = signed;
  console.log('PASS under-floor truncation, interior deletion, altered payload, malformed hash, bad signature, broken link and invalid tail reject');
  env.DRAPIXAI_ISOLATED_AUDIT_CHECKPOINT = advanced.audit.checkpoint;
  const validTail = entries.pop()!;
  await rejectAudit(); // still 244 correctly signed rows
  entries.push(validTail);
  entries[12].id += 1000;
  await rejectAudit();
  entries[12].id = originalRow.id;
  env.DRAPIXAI_ISOLATED_AUDIT_CHECKPOINT = '241:' + 'a'.repeat(64);
  await assert.rejects(start(isolated), /STAGING_CONTINUITY_CHECK_UNAVAILABLE/);
  env.DRAPIXAI_ISOLATED_AUDIT_CHECKPOINT = advanced.audit.checkpoint;
  const encrypted = factors[7].secretCipher;
  factors[7].secretCipher = 'invalid';
  await assert.rejects(start(isolated), /STAGING_MFA_CONTINUITY_FAILED/);
  factors[7].secretCipher = encrypted;
  await start(isolated);
  delete env.DRAPIXAI_ISOLATED_AUDIT_CHECKPOINT;
  console.log('PASS retained checkpoint rejects above-floor rollback and changed prefix, invalid floor and unreadable MFA fail closed');
  entries.push(...suffix);
  factors.splice(2);
  Object.assign(target, original);
  entries[4].action = 'changed';
  entries[7].previousHash = 'changed';
  const broken = await inspect();
  assert.equal(broken.continuityPassed, false);
  assert.equal(broken.audit.unverified, 2);
  assert.equal(broken.audit.firstInvalidEntryId, 5);
  assert.equal(broken.audit.linkBreaks, 1);
  assert.deepEqual(await verifySecurityAuditChain(reader), {
    valid: false, checked: 755, invalidEntryId: 5, reason: 'ENTRY_HASH_MISMATCH',
  });
  for (const field of ['db', 'role', 'branch', 'readonly', 'isolation'] as const) {
    const previous = target[field];
    Object.assign(target, { [field]: 'wrong' });
    await assert.rejects(inspect, /STAGING_TARGET_REJECTED/);
    await assert.rejects(start, /STAGING_CONTINUITY_CHECK_UNAVAILABLE/);
    Object.assign(target, { [field]: previous });
  }
  const cli = require.resolve('./verify-staging-continuity');
  const child = spawnSync(process.execPath, [...(cli.endsWith('.ts') ? ['-r', 'ts-node/register'] : []), cli], {
    input: JSON.stringify({ DATABASE_URL: 'postgresql://invalid.invalid/' + random(), DRAPIXAI_AUDIT_LOG_SECRET: audit1 }),
    timeout: 25000, encoding: 'utf8',
  });
  assert.equal(child.status, 1);
  assert.equal(child.stdout, '');
  assert.match(child.stderr, /^Staging continuity check stopped\. Check the protected profile, staging target and database availability\.\r?\n$/);
  const isolatedChild = spawnSync(process.execPath, [...(cli.endsWith('.ts') ? ['-r', 'ts-node/register'] : []), cli, '--isolated-runtime'], {
    env: { ...sandbox, DRAPIXAI_REQUIRE_NEON_STAGING: '1', DRAPIXAI_AUDIT_LOG_SECRET: audit1,
      NODE_ENV: 'test', PATH: env.PATH, SystemRoot: env.SystemRoot },
    input: '', timeout: 25000, encoding: 'utf8',
  });
  assert.equal(isolatedChild.status, 1);
  assert.equal(isolatedChild.stdout, '');
  assert.equal(isolatedChild.stderr, child.stderr);
  console.log('PASS original and isolated Neon guards, mixed key history, enrollment binding, read-only checks and safe reporting');
}
run().catch(() => { console.error('Staging continuity regression failed'); process.exitCode = 1; });
