import type { PrismaClient, UsageReservation } from '@prisma/client';
import { runDatabaseTransaction } from '../lib/database-transaction';
import { appendSecurityAuditInTransaction } from '../lib/audit-log';
import { lockAccountUsage } from '../lib/usage';
import { recoverySlots } from '../lib/tryon-concurrency';

// The largest configured pre-admission lifetime is one hour. A terminal
// response gets a separate grace period to finish the result transaction.
const grace = 60_000;
const admissionLimit = 3_600_000;

export function recoveryAction(row: UsageReservation, now: Date) {
  if (row.kind !== 'tryon' || row.slotClearedAt) return 'skip';
  if (!row.dispatchedAt) return row.status === 'reserved' && +row.createdAt <= +now - admissionLimit - grace
    ? 'release' : 'skip';
  if (!row.leaseToken) return 'skip'; // Legacy dispatch: never guess the outcome.
  if (row.tryOnResultId !== null || row.status !== 'reserved') return 'clear';
  if (row.terminalAt) return +row.terminalAt <= +now - grace ? 'release' : 'skip';
  if (row.transportAt) return 'await-proof';
  return +row.dispatchedAt <= +now - grace ? 'release' : 'skip';
}

export async function reconcileTryOns(db: PrismaClient, now = new Date(), slots = recoverySlots) {
  // Acknowledge the Redis journal only after persisting an exact token/reservation match.
  const proofs = await slots.proofs().catch(() => {
    console.error('TRYON_RECOVERY_JOURNAL_UNAVAILABLE');
    return [];
  });
  for (const member of proofs) {
    if (!/^[a-f0-9-]{36}:[a-f0-9-]{36}$/.test(member)) {
      console.error('TRYON_RECOVERY_PROOF_INVALID');
      continue;
    }
    const [leaseToken, id] = member.split(':');
    const hold = await db.usageReservation.findFirst({ where: { id, leaseToken, kind: 'tryon' } });
    if (!hold) {
      console.error('TRYON_RECOVERY_PROOF_MISMATCH');
      continue;
    }
    await db.usageReservation.updateMany({ where: { id, leaseToken, terminalAt: null }, data: { terminalAt: now } });
    await slots.consume(member);
  }
  const stale = new Date(+now - grace);
  const rows = await db.usageReservation.findMany({
    where: { kind: 'tryon', slotClearedAt: null, OR: [
      { status: 'reserved', dispatchedAt: null, createdAt: { lte: new Date(+stale - admissionLimit) } },
      { leaseToken: { not: null }, OR: [
        { status: { not: 'reserved' } }, { tryOnResultId: { not: null } },
        { terminalAt: { lte: stale } }, { terminalAt: null, transportAt: null, dispatchedAt: { lte: stale } },
      ] },
    ] },
    orderBy: { admittedAt: 'asc' }, take: 100,
  });
  for (const row of rows) {
    const action = recoveryAction(row, now);
    if (action === 'skip' || action === 'await-proof') continue;
    if (action === 'release') {
      const released = await runDatabaseTransaction(db, async tx => {
        await lockAccountUsage(tx, row.userId);
        // CAS against every dispatch transition, including a concurrent send fence.
        const changed = await tx.usageReservation.updateMany({
          where: { id: row.id, status: 'reserved', tryOnResultId: null, renderId: null,
            dispatchedAt: row.dispatchedAt, leaseToken: row.leaseToken, transportAt: row.transportAt,
            terminalAt: row.terminalAt, slotClearedAt: null },
          data: { status: 'released', settledAt: now,
            ...(!row.dispatchedAt ? { recoveryKey: null, requestDigest: null } : {}) },
        });
        if (!changed.count) return false;
        await appendSecurityAuditInTransaction(tx, {
          actorUserId: row.userId, actorRole: 'system', action: 'billing.quota_released',
          targetType: 'usage_reservation', targetId: row.id, requestId: row.requestId,
          metadata: { kind: 'tryon', reason: row.terminalAt ? 'terminal_without_result' : 'expired_before_transport' },
        });
        return true;
      });
      if (!released) continue;
    }
    // SQL first. Retry a missing Redis acknowledgement on every sweep.
    if (row.leaseToken && !await slots.clear(row.leaseToken, row.userId)) continue;
    await db.usageReservation.updateMany({ where: { id: row.id, slotClearedAt: null }, data: { slotClearedAt: now } });
  }
}
