import { readFileSync } from 'node:fs';
import { Prisma, PrismaClient } from '@prisma/client';
import { normalizeNeonStagingUrl, stagingService } from '../lib/neon-staging';
import { checkStagingContinuity } from '../lib/staging-continuity';

// Original staging always requires a protected profile on stdin.
function originalProfile() {
  if (process.stdin.isTTY) throw Error('PROTECTED_INPUT_REQUIRED');
  const profile = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
  const datasourceUrl = normalizeNeonStagingUrl(profile.DATABASE_URL, 'runtime');
  for (const name of ['DRAPIXAI_AUDIT_LOG_SECRET', 'DRAPIXAI_AUDIT_LOG_PREVIOUS_SECRETS',
    'DRAPIXAI_MERCHANT_MFA_KEY', 'DRAPIXAI_MERCHANT_MFA_PREVIOUS_KEY']) {
    const value = profile[name];
    if (value === undefined) delete process.env[name];
    else if (typeof value === 'string') process.env[name] = value;
    else throw Error('PROFILE_INVALID');
  }
  return datasourceUrl;
}

// Run inside the isolated API image with its existing service identity.
// No server import, dotenv, scheduler, profile export or fallback to original.
async function isolatedProfile() {
  const { loadExternalSecrets } = await import('../lib/external-secrets');
  await loadExternalSecrets();
  if (stagingService(process.env) !== 'isolated-api-service') throw Error('WRONG_PROFILE');
  const url = new URL(normalizeNeonStagingUrl(process.env.DATABASE_URL, 'isolated-api-service'));
  url.searchParams.set('connection_limit', '1');
  return url.toString();
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--isolated-runtime')) throw Error('INVALID_MODE');
  const isolated = args.length === 1;
  const datasourceUrl = isolated ? await isolatedProfile() : originalProfile();
  if ((process.env.DRAPIXAI_AUDIT_LOG_SECRET || '').trim().length < 32) throw Error('AUDIT_KEY_REQUIRED');
  const db = new PrismaClient({ datasourceUrl, log: [] });
  try {
    const report = await db.$transaction(tx => checkStagingContinuity(tx, isolated ? 'isolated-api-service' : 'api-service'), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30_000,
    });
    console.log(JSON.stringify({ site: isolated ? 'isolated' : 'original', ...report }));
    if (!report.continuityPassed) process.exitCode = 2;
  } finally {
    await db.$disconnect();
  }
}

main().catch(() => {
  console.error('Staging continuity check stopped. Check the protected profile, staging target and database availability.');
  process.exitCode = 1;
});
