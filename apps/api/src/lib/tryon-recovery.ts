import { createHash, createHmac } from 'node:crypto';
import type { PrismaClient, UsageReservation } from '@prisma/client';
import type { RecoveryBinding } from './quota-reservations';

type Owner = { userId: number; apiKeyId: number; productId: string; publicApi: boolean };
const validKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9._:-]{16,128}$/.test(value);

export function recoveryKey(owner: Owner, key: string) {
  if (!validKey(key)) throw Error('INVALID_RECOVERY_KEY');
  return createHash('sha256').update(JSON.stringify([
    owner.publicApi ? 'v1' : 'sdk', owner.userId, owner.apiKeyId, key,
  ])).digest('hex');
}

export function bindTryOn(owner: Owner, key: string, image: Buffer, settings: unknown[]): RecoveryBinding {
  // A per-operation fingerprint, never a reusable hash of a shopper photo.
  const identity = recoveryKey(owner, key);
  return {
    recoveryKey: identity, recoveryProduct: owner.productId,
    requestDigest: createHmac('sha256', key).update(JSON.stringify([identity, owner.productId, ...settings]))
      .update(image).digest('hex'),
  };
}

export function recoveryStatus(row: UsageReservation, now = Date.now()) {
  if (row.status === 'committed') return 'delivered';
  if (row.status === 'released' || row.deliveryDue && +row.deliveryDue <= now) return 'expired';
  if (row.tryOnResultId !== null) return 'awaiting_confirmation';
  if (row.transportAt && !row.terminalAt && now - +row.transportAt > 3_600_000) return 'reconciliation_required';
  return row.dispatchedAt ? 'running' : 'reserved';
}

// A lookup never claims a slot, refreshes a deadline or dispatches a render.
export async function lookupTryOn(db: PrismaClient, owner: Owner, key: unknown, reservationId?: unknown) {
  if (typeof owner.productId !== 'string' || !owner.productId || owner.productId.length > 160) return null;
  if (reservationId !== undefined && (typeof reservationId !== 'string'
      || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(reservationId))) return null;
  if (key === undefined ? !reservationId : !validKey(key)) return null;
  return db.usageReservation.findFirst({ where: {
    id: reservationId, userId: owner.userId, apiKeyId: owner.apiKeyId, kind: 'tryon',
    recoveryProduct: owner.productId, recoveryKey: validKey(key) ? recoveryKey(owner, key) : undefined,
  } });
}
