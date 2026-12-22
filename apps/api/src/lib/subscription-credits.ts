import type { Prisma } from '@prisma/client';
import { topUp } from './launch-offers.json';

export type Quality = 'standard' | 'hd';
type Lot = { packRef: string; remaining: number; expiresAt: Date };
export function remainingDeliveries(credits: number, quality: Quality) {
  // Remaining balances can be smaller than the minimum purchase.
  return Math.floor(credits / topUp[quality]);
}
export function creditValue(credits: number, quality: Quality) {
  if (!Number.isSafeInteger(credits) || credits < topUp.minimum || credits > 2147483647) throw Error('INVALID_CREDIT_COUNT');
  if (!['standard','hd'].includes(quality)) throw Error('INVALID_QUALITY');
  const cost = topUp[quality];
  return { deliveries: remainingDeliveries(credits, quality), remainder: credits % cost };
}

// Keep one source per result. Two HD credits may span two purchased packs,
// but a partially available pack cannot be combined with a monthly unit.
export function allocate(lots: Lot[], quality: Quality, monthlyEnd: Date, monthlyAvailable: boolean) {
  if (!['standard','hd'].includes(quality)) throw Error('INVALID_QUALITY');
  let needed = topUp[quality];
  const draws: { packRef: string; credits: number }[] = [];
  for (const lot of lots) {
    if (lot.remaining <= 0) continue;
    if (monthlyAvailable && lot.expiresAt >= monthlyEnd) return [];
    const credits = Math.min(needed, lot.remaining);
    draws.push({ packRef: lot.packRef, credits });
    needed -= credits;
    if (needed === 0) return draws;
  }
  return monthlyAvailable ? [] : null;
}

// Cancellation is stamped by PostgreSQL in UTC at millisecond precision.
// Sample its wall clock after locks, never the transaction start or API clock.
export async function creditCutoff(tx: Prisma.TransactionClient, at: Date) {
  const [row] = await tx.$queryRaw<{ now: Date }[]>`
    SELECT (clock_timestamp() AT TIME ZONE 'UTC')::timestamp(3) AS "now"`;
  return new Date(Math.max(at.getTime(), row.now.getTime()));
}

// Call while holding the account lock. The ledger uses reservation status as
// its sole source of truth. A release restores credits only until pack expiry.
export async function balances(tx: Prisma.TransactionClient, userId: number, subscriptionId: string, at: Date) {
  // A request may have waited for the usage lock since admission. Never
  // revive a cancelled or refunded pack using that older request timestamp.
  const cutoff = await creditCutoff(tx, at);
  const packs = await tx.subscriptionCreditPack.findMany({
    where: { userId, subscriptionId, purchasedAt: { lte: at }, OR: [{voidedAt:null}, {voidedAt:{gt:cutoff}}], expiresAt: { gt: cutoff } },
    select: { paymentRef:true, credits:true, expiresAt:true }, orderBy:[{expiresAt:'asc'},{purchasedAt:'asc'},{sequence:'asc'}],
  });
  if (!packs.length) return [];
  const draws = await tx.subscriptionDraw.groupBy({ by:['packRef'], _sum:{credits:true},
    where:{ packRef:{in:packs.map(p=>p.paymentRef)}, reservation:{status:{in:['reserved','committed']}} } });
  const used = new Map(draws.map(d=>[d.packRef,d._sum.credits ?? 0]));
  return packs.map(p=>({packRef:p.paymentRef,remaining:p.credits-(used.get(p.paymentRef) ?? 0),expiresAt:p.expiresAt}));
}
