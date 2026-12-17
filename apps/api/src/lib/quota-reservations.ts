import { balances, allocate } from './subscription-credits';
import { developerBlock } from './developer-spend';
import { createHash, timingSafeEqual } from 'node:crypto';
import { Prisma, PrismaClient, TryOnResult } from '@prisma/client';
import { getPlanAccessContext } from './plans';
import { accrueMeteredResult, meteredEnabled, meteredPeriod, meteredRate } from './metered-api';
import { getUsagePeriodBounds, incrementUsageInTransaction, lockAccountUsage } from './usage';
import { runDatabaseTransaction } from './database-transaction';
import { appendSecurityAuditInTransaction } from './audit-log';

export type QuotaTicket = {
  id: string; userId: number; apiKeyId: number; requestId: string; kind: 'tryon' | 'legacy_render';
};

export const reserveTryOnUsage = async (
  prisma: PrismaClient, userId: number, apiKeyId: number, requestId: string,
  kind: QuotaTicket['kind'] = 'tryon', at = new Date(), publicApi = false,
) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(requestId)
    || !['tryon', 'legacy_render'].includes(kind) || !Number.isFinite(at.getTime())) {
    throw new Error('QUOTA_REQUEST_INVALID');
  }
  return runDatabaseTransaction(prisma, async (transaction) => {
    await lockAccountUsage(transaction, userId);
    const key = await transaction.apiKey.findFirst({
      where: { id: apiKeyId, userId, isActive: true, revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: at } }] }, include: { user: true },
    });
    if (!key) return { ok: false as const, reason: 'API_KEY_INACTIVE' as const };
    if (key.deliveryPausedAt) return { ok: false as const, reason: 'DELIVERY_CONFIRMATION_PAUSED' as const };
    const user = key.user;
    const plan = getPlanAccessContext({ ...user, at });
    const metered = publicApi && kind === 'tryon' && key.kind === 'manual'
      && user.planType === 'api_metered' && meteredEnabled();
    if (key.fundingMode && !metered) return { ok: false as const, reason: 'DEVELOPER_KEY_REQUIRES_REST' as const };
    if (metered) {
      const reason = await developerBlock(transaction, key, user.merchantMfaEnabled, at);
      if (reason) return { ok: false as const, reason };
    }
    if (!metered && (!plan.active || !Number.isSafeInteger(plan.quota) || plan.quota <= 0)) {
      return { ok: false as const, reason: 'PLAN_INACTIVE' as const };
    }
    if (await transaction.usageReservation.findUnique({ where: { requestId } })) {
      return { ok: false as const, reason: 'REQUEST_ALREADY_RESERVED' as const };
    }
    const period = metered ? meteredPeriod(at) : getUsagePeriodBounds(user, at);
    if (period.periodEnd <= period.periodStart) throw new Error('QUOTA_PERIOD_INVALID');
    let draws: {packRef:string;credits:number}[] | null = [];
    if (!metered) {
      const used = await transaction.billingUsagePeriod.aggregate({
        where: { periodStart: period.periodStart, periodEnd: period.periodEnd, apiKey: { userId } },
        _sum: { renderCount: true },
      });
      // A remote worker may still be running. Only terminal evidence releases a hold.
      const held = await transaction.usageReservation.count({
        where: { userId, periodStart: period.periodStart, periodEnd: period.periodEnd, status: 'reserved', meteredUnitMinor: null, prepaidUnitMinor: null, draws:{none:{}} },
      });
      const lots = kind === 'tryon' && user.subscriptionId && ['active','non_renewing'].includes(user.subscriptionStatus ?? '')
        && ['starter','growth','enterprise'].includes(plan.normalizedPlan)
        ? await balances(transaction, userId, user.subscriptionId, at) : [];
      draws = allocate(lots, 'standard', period.periodEnd, (used._sum.renderCount || 0) + held < plan.quota);
      if (draws === null) return { ok: false as const, reason: 'QUOTA_EXCEEDED' as const };
    }
    const reservation = await transaction.usageReservation.create({ data: {
      requestId, userId, apiKeyId, kind, quota: metered ? null : plan.quota, admittedAt: at,
      meteredUnitMinor: metered && key.fundingMode !== 'prepaid' ? meteredRate : null,
      prepaidUnitMinor: metered && key.fundingMode === 'prepaid' ? meteredRate : null,
      periodStart: period.periodStart, periodEnd: period.periodEnd,
    } });
    if (draws.length) await transaction.subscriptionDraw.createMany({
      data: draws.map(draw => ({ ...draw, reservationId: reservation.id })),
    });
    const ticket: QuotaTicket = { id: reservation.id, userId, apiKeyId, requestId, kind };
    await auditReservation(transaction, ticket, 'billing.quota_reserved',
      metered ? { unitAmountMinor: meteredRate, currency: 'INR' } : { quota: plan.quota });
    return { ok: true as const, ticket, plan };
  });
};

const readTicket = async (transaction: Prisma.TransactionClient, ticket: QuotaTicket) => {
  const reservation = await transaction.usageReservation.findFirst({ where: ticket });
  if (!reservation) throw new Error('QUOTA_RESERVATION_NOT_FOUND');
  return reservation;
};

const auditReservation = (transaction: Prisma.TransactionClient, ticket: QuotaTicket, action: string,
  metadata: Record<string, string | number | boolean | null> = {}) => appendSecurityAuditInTransaction(transaction, {
  actorUserId: ticket.userId, actorRole: 'system', action,
  targetType: 'usage_reservation', targetId: ticket.id, requestId: ticket.requestId,
  metadata: { kind: ticket.kind, ...metadata },
});

export const markUsageDispatched = async (prisma: PrismaClient, ticket: QuotaTicket, renderId?: number) => {
  await runDatabaseTransaction(prisma, async (transaction) => {
    await lockAccountUsage(transaction, ticket.userId);
    const reservation = await readTicket(transaction, ticket);
    if (reservation.status !== 'reserved' || reservation.dispatchedAt) throw new Error('QUOTA_ALREADY_DISPATCHED');
    if (ticket.kind === 'legacy_render') {
      if (!renderId || !await transaction.render.findFirst({ where: { id: renderId, apiKeyId: ticket.apiKeyId } })) {
        throw new Error('QUOTA_RENDER_NOT_FOUND');
      }
    } else if (renderId !== undefined) throw new Error('QUOTA_KIND_MISMATCH');
    await transaction.usageReservation.update({ where: { id: ticket.id }, data: { dispatchedAt: new Date(), renderId } });
    await auditReservation(transaction, ticket, 'billing.quota_dispatched');
  });
};

export const releaseUndispatchedUsage = async (prisma: PrismaClient, ticket: QuotaTicket) => {
  return runDatabaseTransaction(prisma, async (transaction) => {
    await lockAccountUsage(transaction, ticket.userId);
    const reservation = await readTicket(transaction, ticket);
    if (reservation.status !== 'reserved' || reservation.dispatchedAt) return false;
    await transaction.usageReservation.update({ where: { id: ticket.id }, data: { status: 'released', settledAt: new Date() } });
    await auditReservation(transaction, ticket, 'billing.quota_released', { reason: 'not_dispatched' });
    return true;
  });
};

// Server-only lifecycle proof, never supplied from request JSON. The caller
// must establish no transport invocation or an authenticated terminal receipt.
export const releaseProvenNoResultUsage = async (
  prisma: PrismaClient, ticket: QuotaTicket,
  reason: 'transport_not_invoked' | 'ai_not_dispatched' | 'ai_terminal_failure',
) => {
  if (ticket.kind !== 'tryon' || !['transport_not_invoked','ai_not_dispatched','ai_terminal_failure'].includes(reason)) throw new Error('QUOTA_RELEASE_PROOF_INVALID');
  return runDatabaseTransaction(prisma, async transaction => {
    await lockAccountUsage(transaction, ticket.userId);
    const reservation = await readTicket(transaction, ticket);
    if (reservation.status !== 'reserved' || reservation.tryOnResultId != null || reservation.renderId != null) return false;
    await transaction.usageReservation.update({ where: { id: ticket.id }, data: { status: 'released', settledAt: new Date() } });
    await auditReservation(transaction, ticket, 'billing.quota_released', { reason });
    return true;
  });
};

export const commitTryOnResultUsage = async (
  prisma: PrismaClient, ticket: QuotaTicket, data: Prisma.TryOnResultUncheckedCreateInput,
  finalize?: (transaction: Prisma.TransactionClient, result: TryOnResult) => Promise<void>,
  deliveryProof?: string,
) => {
  if (ticket.kind !== 'tryon' || data.userId !== ticket.userId || data.apiKeyId !== ticket.apiKeyId
    || data.requestId !== ticket.requestId || !['generated', 'rejected'].includes(data.status || '')
    || data.personImageUrl != null || data.resultImageUrl != null) {
    throw new Error('QUOTA_RESULT_MISMATCH');
  }
  return runDatabaseTransaction(prisma, async (transaction) => {
    await lockAccountUsage(transaction, ticket.userId);
    const reservation = await readTicket(transaction, ticket);
    if (reservation.tryOnResultId !== null) {
      return transaction.tryOnResult.findUniqueOrThrow({ where: { id: reservation.tryOnResultId } });
    }
    if (reservation.status !== 'reserved' || !reservation.dispatchedAt) throw new Error('QUOTA_RESULT_STATE_INVALID');
    const result = await transaction.tryOnResult.create({ data });
    const generated = data.status === 'generated';
    if (generated && (!deliveryProof || !/^[a-f0-9]{64}$/.test(deliveryProof))) throw new Error('DELIVERY_PROOF_REQUIRED');
    await transaction.usageReservation.update({ where: { id: ticket.id }, data: {
      tryOnResultId: result.id,
      ...(generated ? { deliveryProof, deliveryDue: new Date(Date.now() + 300_000) }
        : { status: 'released', settledAt: new Date() }),
    } });
    await auditReservation(transaction, ticket, generated ? 'billing.delivery_pending' : 'billing.quota_released', {
      tryOnResultId: result.id, reason: generated ? 'awaiting_confirmation' : 'quality_rejected',
    });
    await finalize?.(transaction, result);
    return result;
  });
};

// A response header alone is insufficient. The recipient also hashes the received bytes.
export const deliveryDigest = (nonce: string, imageSha256: string) =>
  createHash('sha256').update(nonce + ':' + imageSha256).digest('hex');

export async function confirmDelivery(db: PrismaClient, userId: number, apiKeyId: number,
  resultId: number, proof: string, permits: (product: string | null) => boolean) {
  if (!Number.isSafeInteger(resultId) || resultId < 1 || resultId > 2147483647
      || typeof proof !== 'string' || !/^[a-f0-9]{64}$/.test(proof)) return false;
  return runDatabaseTransaction(db, async tx => {
    await lockAccountUsage(tx, userId);
    const hold = await tx.usageReservation.findFirst({ where: { userId, apiKeyId, tryOnResultId: resultId, kind: 'tryon' }, include:{ draws:true } });
    if (!hold?.deliveryProof || !hold.deliveryDue ||
        !timingSafeEqual(Buffer.from(proof, 'hex'), Buffer.from(hold.deliveryProof, 'hex'))) return false;
    const result = await tx.tryOnResult.findFirst({ where: { id: resultId, userId, apiKeyId, requestId: hold.requestId } });
    if (!result || !permits(result.productId)) return false;
    if (hold.status === 'committed') return true;
    if (hold.status !== 'reserved' || hold.deliveryDue <= new Date() || result.status !== 'generated') return false;
    const billId = hold.meteredUnitMinor === null ? null : await accrueMeteredResult(tx, userId, hold.meteredUnitMinor);
    await incrementUsageInTransaction(tx, apiKeyId, hold.admittedAt, billId || hold.prepaidUnitMinor !== null || hold.draws.length ? null : hold);
    await tx.usageReservation.update({ where: { id: hold.id }, data: { status: 'committed', settledAt: new Date(), billId } });
    await tx.apiKey.update({ where: { id: apiKeyId }, data: { missedDeliveries: 0 } });
    await auditReservation(tx, { ...hold, kind: 'tryon' }, 'billing.quota_committed', {
      tryOnResultId: resultId, reason: 'delivery_confirmed',
      funding: billId ? 'metered' : hold.prepaidUnitMinor ? 'prepaid' : hold.draws.length ? 'top_up' : 'monthly',
    });
    return true;
  });
}

// Only completed renders with an explicit acknowledgement deadline can time out.
// Never infer worker termination from a lost client connection.
export async function releaseMissedDeliveries(db: PrismaClient, now = new Date()) {
  const due = await db.usageReservation.findMany({
    where: { deliveryDue: { lte: now }, status: 'reserved', kind: 'tryon', tryOnResultId: { not: null } },
    orderBy: { deliveryDue: 'asc' }, take: 100,
  });
  const configured = Number(process.env.DRAPIXAI_MISSING_ACK_LIMIT);
  const threshold = Number.isSafeInteger(configured) && configured > 0 ? configured : 3;
  for (const row of due) await runDatabaseTransaction(db, async tx => {
    await lockAccountUsage(tx, row.userId);
    const changed = await tx.usageReservation.updateMany({
      where: { id: row.id, status: 'reserved', deliveryDue: { lte: now } },
      data: { status: 'released', settledAt: now, deliveryProof: null, deliveryDue: null },
    });
    if (!changed.count) return;
    const key = await tx.apiKey.update({ where: { id: row.apiKeyId }, data: { missedDeliveries: { increment: 1 } } });
    const pause = key.missedDeliveries >= threshold && !key.deliveryPausedAt;
    if (pause) await tx.apiKey.update({ where: { id: row.apiKeyId }, data: { deliveryPausedAt: now } });
    await auditReservation(tx, { ...row, kind: 'tryon' }, 'billing.quota_released',
      { reason: 'unconfirmed_delivery', integrationPaused: pause });
  });
}

export const commitLegacyRenderUsage = async (prisma: PrismaClient, ticket: QuotaTicket) => {
  return runDatabaseTransaction(prisma, async (transaction) => {
    await lockAccountUsage(transaction, ticket.userId);
    const reservation = await readTicket(transaction, ticket);
    if (ticket.kind !== 'legacy_render' || !reservation.renderId || !reservation.dispatchedAt) throw new Error('QUOTA_RENDER_STATE_INVALID');
    if (reservation.status === 'committed') return;
    if (reservation.status !== 'reserved') throw new Error('QUOTA_RENDER_STATE_INVALID');
    await incrementUsageInTransaction(transaction, ticket.apiKeyId, reservation.admittedAt, reservation);
    await transaction.usageReservation.update({ where: { id: ticket.id }, data: { status: 'committed', settledAt: new Date() } });
    await auditReservation(transaction, ticket, 'billing.quota_committed', { renderId: reservation.renderId, reason: 'legacy_queued' });
  });
};
