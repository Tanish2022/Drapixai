import type { Prisma, PrismaClient } from '@prisma/client';
import { inspectSecurityAuditChain } from './audit-log';
import { merchantFactorReadable, merchantMfaConfigured } from './merchant-mfa';
import { NEON_ISOLATED, NEON_STAGING, type StagingService } from './neon-staging';

// Minimums from the original staging inventory. A fresh branch or an empty
// history cannot establish continuity. This check cannot certify a release.
const inventory = {
  'api-service': { ...NEON_STAGING, auditRows: 755, factors: 2 },
  'isolated-api-service': { ...NEON_ISOLATED, auditRows: 165, factors: 8 },
} as const;

// The pinned staging site must verify its own loaded profile before importing
// server.ts, which registers scheduled writers as well as HTTP handlers.
export async function requireStagingContinuity(db: Pick<PrismaClient, '$transaction'>, service: StagingService = 'api-service') {
  let report;
  try {
    report = await db.$transaction(tx => checkStagingContinuity(tx, service), {
      isolationLevel: 'RepeatableRead', timeout: 30_000,
    });
  } catch {
    // Bootstrap prints error messages. Do not forward driver or secret errors.
    throw new Error('STAGING_CONTINUITY_CHECK_UNAVAILABLE');
  }
  if (!report.audit.passed) throw new Error('STAGING_AUDIT_CONTINUITY_FAILED');
  if (!report.mfa.passed) throw new Error('STAGING_MFA_CONTINUITY_FAILED');
}

export async function checkStagingContinuity(tx: Prisma.TransactionClient, service: StagingService = 'api-service') {
  const expected = inventory[service];
  await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
  const [target] = await tx.$queryRaw<Array<{ db: string, role: string, branch: string, readonly: string }>>`
    SELECT current_database() AS db, current_user AS role, current_setting('neon.branch_id', true) AS branch,
           current_setting('transaction_read_only') AS readonly`;
  if (target?.db !== expected.database || target.role !== expected.runtimeRole ||
      target.branch !== expected.branchId || target.readonly !== 'on') throw Error('STAGING_TARGET_REJECTED');
  if ((process.env.DRAPIXAI_AUDIT_LOG_SECRET || '').trim().length < 32) throw Error('AUDIT_KEY_REQUIRED');

  const audit = await inspectSecurityAuditChain(tx);
  const enabled = await tx.user.count({ where: { merchantMfaEnabled: true } });
  const factors = await tx.merchantAuthenticator.findMany({
    select: { userId: true, secretCipher: true, user: { select: { merchantMfaEnabled: true } } },
  });
  const activeKey = merchantMfaConfigured();
  const readable = factors.filter(f => merchantFactorReadable(f.userId, f.secretCipher)).length;
  const aligned = enabled === factors.length && factors.every(f => f.user.merchantMfaEnabled);
  const auditPassed = audit.valid && audit.checked >= expected.auditRows;
  const factorsPassed = activeKey && aligned && readable === factors.length && enabled >= expected.factors;
  return {
    verifiedReadOnlyTarget: true,
    audit: { rows: audit.checked, unverified: audit.unverified, linkBreaks: audit.linkBreaks,
      firstError: audit.reason, firstInvalidEntryId: audit.invalidEntryId, passed: auditPassed },
    mfa: { enabled, stored: factors.length, aligned, activeKey, readable, passed: factorsPassed },
    continuityPassed: auditPassed && factorsPassed,
  };
}
