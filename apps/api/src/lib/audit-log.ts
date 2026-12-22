import crypto from 'crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { DatabaseLockBusy, runDatabaseTransaction } from './database-transaction';
import { verifiedStagingClient } from './staging-runtime';

type AuditInput = {
  actorUserId?: number | null;
  actorRole: string;
  action: string;
  targetType?: string | null;
  targetId?: string | number | null;
  outcome?: 'success' | 'failure' | 'denied';
  requestId?: string | null;
  ip?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
};

const auditSecret = () => {
  const secret = (process.env.DRAPIXAI_AUDIT_LOG_SECRET || '').trim();
  if (process.env.NODE_ENV === 'production' && secret.length < 32) {
    throw new Error('AUDIT_LOG_SECRET_NOT_CONFIGURED');
  }
  return secret || 'development-audit-secret-not-for-production';
};

const auditVerificationSecrets = () => {
  const previous = (process.env.DRAPIXAI_AUDIT_LOG_PREVIOUS_SECRETS || '')
    .split(',')
    .map((secret) => secret.trim())
    .filter((secret) => secret.length >= 32);
  return [...new Set([auditSecret(), ...previous])];
};

const hashIp = (ip: string | null | undefined) => ip
  ? crypto.createHmac('sha256', auditSecret()).update(ip).digest('hex')
  : null;

const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  }
  return value;
};

const buildAuditHash = (payload: Record<string, unknown>, secret = auditSecret()) => crypto
  .createHmac('sha256', secret)
  .update(JSON.stringify(canonicalize(payload)))
  .digest('hex');

export const appendSecurityAudit = async (prisma: PrismaClient, input: AuditInput) => {
  return runDatabaseTransaction(prisma, (transaction) => appendSecurityAuditInTransaction(transaction, input));
};

// Call through runDatabaseTransaction so a busy chain lock rolls back the whole
// operation before retry. READ COMMITTED reads the latest locked predecessor.
export const appendSecurityAuditInTransaction = async (transaction: Prisma.TransactionClient, input: AuditInput) => {
  // Also protect direct CLI writers that construct their own Prisma client.
  verifiedStagingClient();
  const createdAt = new Date();
  const [lock] = await transaction.$queryRaw<Array<{ acquired: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtext('drapixai-security-audit-chain')) AS acquired`;
  if (!lock?.acquired) throw new DatabaseLockBusy();
  const previous = await transaction.securityAuditLog.findFirst({
    orderBy: { id: 'desc' },
    select: { entryHash: true },
  });
  const previousHash = previous?.entryHash || 'GENESIS';
  const payload = {
      actorUserId: input.actorUserId || null,
      actorRole: input.actorRole,
      action: input.action,
      targetType: input.targetType || null,
      targetId: input.targetId === undefined || input.targetId === null ? null : String(input.targetId),
      outcome: input.outcome || 'success',
      requestId: input.requestId || null,
      ipHash: hashIp(input.ip),
      metadata: input.metadata || null,
      previousHash,
      createdAt: createdAt.toISOString(),
  };
  const entryHash = buildAuditHash(payload);
  return transaction.securityAuditLog.create({
      data: {
        actorUserId: input.actorUserId || null,
        actorRole: input.actorRole,
        action: input.action,
        targetType: input.targetType || null,
        targetId: input.targetId === undefined || input.targetId === null ? null : String(input.targetId),
        outcome: input.outcome || 'success',
        requestId: input.requestId || null,
        ipHash: hashIp(input.ip),
        metadata: input.metadata ? input.metadata as Prisma.InputJsonValue : undefined,
        previousHash,
        entryHash,
        createdAt,
      },
  });
};

// Report every mismatch during a cutover. Keep the first failure for the
// existing verifier and never include event contents or signatures in reports.
export const inspectSecurityAuditChain = async (
  prisma: Pick<Prisma.TransactionClient, 'securityAuditLog'>,
  anchor?: { rows: number; digest: string },
) => {
  const entries = await prisma.securityAuditLog.findMany({ orderBy: { id: 'asc' } });
  const secrets = auditVerificationSecrets();
  let linkBreaks = 0, unverified = 0, malformed = 0;
  // IDs can have gaps after transaction rollbacks. Bind their actual order to
  // the signed records without exporting any row, entry hash or key.
  const prefix = crypto.createHash('sha256');
  let anchorMatched = !anchor;
  const canonicalHash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  let firstFailure: { invalidEntryId: typeof entries[number]['id'], reason: string } | undefined;
  let expectedPreviousHash = 'GENESIS';
  for (const [index, entry] of entries.entries()) {
    prefix.update(JSON.stringify([entry.id, entry.entryHash]) + '\n');
    if (anchor && index + 1 === anchor.rows) anchorMatched = prefix.copy().digest('hex') === anchor.digest;
    if (!canonicalHash(entry.entryHash) || (index > 0 && !canonicalHash(entry.previousHash))) malformed++;
    if (entry.previousHash !== expectedPreviousHash) {
      linkBreaks++;
      firstFailure ??= { invalidEntryId: entry.id, reason: 'PREVIOUS_HASH_MISMATCH' };
    }
    const hashPayload = {
      actorUserId: entry.actorUserId,
      actorRole: entry.actorRole,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      outcome: entry.outcome,
      requestId: entry.requestId,
      ipHash: entry.ipHash,
      metadata: entry.metadata,
      previousHash: entry.previousHash,
      createdAt: entry.createdAt.toISOString(),
    };
    const hashMatches = canonicalHash(entry.entryHash)
      && secrets.some((secret) => {
        const expectedHash = buildAuditHash(hashPayload, secret);
        return crypto.timingSafeEqual(Buffer.from(entry.entryHash, 'hex'), Buffer.from(expectedHash, 'hex'));
      });
    if (!hashMatches) {
      unverified++;
      firstFailure ??= { invalidEntryId: entry.id, reason: 'ENTRY_HASH_MISMATCH' };
    }
    expectedPreviousHash = entry.entryHash;
  }
  return { valid: !firstFailure && !malformed && anchorMatched, checked: entries.length, malformed,
    digest: prefix.digest('hex'), anchorMatched, invalidEntryId: firstFailure?.invalidEntryId ?? null,
    reason: firstFailure?.reason ?? null, linkBreaks, unverified };
};

export const verifySecurityAuditChain = async (prisma: Pick<Prisma.TransactionClient, 'securityAuditLog'>) => {
  const { valid, checked, invalidEntryId, reason } = await inspectSecurityAuditChain(prisma);
  return { valid, checked, invalidEntryId, reason };
};
