import type { ApiKey, Prisma } from '@prisma/client';
import { getApiEnvironment } from './api-key-auth';
import { postpaidCeiling } from './launch-pricing';
import { meteredPeriod } from './metered-api';

type Tx = Prisma.TransactionClient;
export const validLimit = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 2147483647;

// Deposits come only from reconciled payments. Every reserved unit reduces the
// spendable balance, including work admitted in a previous monthly period.
export async function wallet(tx: Tx, userId: number) {
  const deposits = await tx.walletDeposit.aggregate({ where: { userId }, _sum: { amountMinor: true, reversedMinor: true } });
  const amounts = await tx.usageReservation.groupBy({
    by: ['status'], where: { userId, prepaidUnitMinor: { not: null }, status: { in: ['reserved','committed'] } },
    _sum: { prepaidUnitMinor: true },
  });
  const total = (status: string) => amounts.find(a => a.status === status)?._sum.prepaidUnitMinor ?? 0;
  const balance = (deposits._sum.amountMinor ?? 0) - (deposits._sum.reversedMinor ?? 0) - total('committed');
  return { balance, held: total('reserved'), available: balance - total('reserved') };
}

export async function spend(tx: Tx, userId: number, apiKeyId: number | undefined, at: Date) {
  const { periodStart, periodEnd } = meteredPeriod(at);
  const amounts = await tx.usageReservation.groupBy({
    by: ['status'], where: { userId, apiKeyId,
      ...(apiKeyId === undefined ? { meteredUnitMinor: { not: null } } : {}),
      OR: [{ status: 'reserved' }, { status: 'committed', settledAt: { gte: periodStart, lt: periodEnd } }] },
    _sum: { prepaidUnitMinor: true, meteredUnitMinor: true },
  });
  const total = (status: string) => {
    const sum = amounts.find(a => a.status === status)?._sum;
    return (sum?.prepaidUnitMinor ?? 0) + (sum?.meteredUnitMinor ?? 0);
  };
  return { spent: total('committed'), held: total('reserved') };
}

// One grouped query covers every active key. Use settlement time for billed
// usage and include unresolved holds across the month boundary, as at admission.
export async function keyBudgets(tx: Tx, userId: number, at: Date) {
  const { periodStart, periodEnd } = meteredPeriod(at);
  const keys = await tx.apiKey.findMany({
    where: { userId, kind:'manual', fundingMode:{not:null}, isActive:true, revokedAt:null,
      OR:[{expiresAt:null},{expiresAt:{gt:at}}] },
    select: { id:true, monthlyLimitMinor:true, serviceQuality:true, fundingMode:true, deliveryPausedAt:true },
    orderBy:{id:'asc'},
  });
  const totals = await tx.usageReservation.groupBy({
    by:['apiKeyId','status'],
    where:{userId,apiKeyId:{in:keys.map(k=>k.id)}, OR:[
      {status:'reserved'}, {status:'committed',settledAt:{gte:periodStart,lt:periodEnd}}
    ]}, _sum:{prepaidUnitMinor:true,meteredUnitMinor:true},
  });
  const amounts = new Map(totals.map(t=>[t.apiKeyId+':'+t.status,
    (t._sum.prepaidUnitMinor??0)+(t._sum.meteredUnitMinor??0)]));
  return keys.map(key=>{
    const spentMinor=amounts.get(key.id+':committed')??0;
    const heldMinor=amounts.get(key.id+':reserved')??0;
    return {...key,spentMinor,heldMinor,remainingMinor:Math.max(0,(key.monthlyLimitMinor??0)-spentMinor-heldMinor)};
  });
}

// At dispatch the existing hold already counts against every applicable cap.
type CheckPhase = 'admission' | 'dispatch';
const additionalCost = (phase: CheckPhase, rate: number) => phase === 'dispatch' ? 0 : rate;

export async function postpaidBlocked(tx: Tx, userId: number, at: Date, phase: CheckPhase = 'admission') {
  const account = await tx.developerAccount.findUnique({ where: { userId } });
  if (account?.closedAt || account?.fundingBlockedAt) return 'FUNDING_SUSPENDED';
  if (!account?.mandateValidUntil || account.mandateValidUntil <= at) return 'AUTOPAY_REQUIRED';
  // Include ended periods even before the scheduler has stamped issuedAt.
  if (await tx.apiUsageBill.findFirst({ where: { userId, OR: [{periodEnd:{lte:at}}, {issuedAt:{not:null}}], paidAt: null } })) return 'PRIOR_BILL_UNPAID';
  const { spent, held } = await spend(tx, userId, undefined, at);
  const approved = process.env['DRAPIXAI_POSTPAID_CEILINGS_' + account.currency + '_MINOR'];
  if (!approved || !/^([1-9]\d{0,9},){3}[1-9]\d{0,9}$/.test(approved)) return 'ACCOUNT_CREDIT_LIMIT';
  const cycles = await tx.apiUsageBill.count({ where: {
    userId, currency:account.currency, amountMinor:{gt:0}, periodEnd:{lte:at},
    paidAt:{lte:at}, issuedAt:{lte:at}, refundedMinor:0,
  } });
  // The operator-approved risk ceiling still wins over a higher earned tier.
  let ceiling: number;
  try {
    ceiling = Math.min(account.approvedLimitMinor,postpaidCeiling(cycles,approved.split(',').map(Number)));
  } catch { return 'ACCOUNT_CREDIT_LIMIT'; }
  if (!validLimit(ceiling) || spent + held + additionalCost(phase,account.unitMinor) > ceiling) return 'ACCOUNT_CREDIT_LIMIT';
  return null;
}

// Caller holds the same transaction-scoped account lock as settlement and release.
// The agreed tax-inclusive rate is the total price. Never add tax outside a cap.
export async function developerBlock(tx: Tx, key: ApiKey, hasMfa: boolean, at: Date, phase: CheckPhase = 'admission') {
  const { userId, fundingMode } = key;
  if (!fundingMode) {
    if (await tx.developerAccount.findUnique({ where: { userId } })) return 'KEY_FUNDING_REQUIRED';
    // Historical test subscriptions are never a path around production controls.
    return getApiEnvironment() === 'live' || process.env.NODE_ENV !== 'test' ? 'KEY_FUNDING_REQUIRED' : null;
  }
  if (fundingMode !== 'prepaid' && fundingMode !== 'postpaid') return 'KEY_FUNDING_REQUIRED';
  if (!hasMfa) return 'MFA_REQUIRED';
  if (key.serviceQuality !== 'standard') return 'QUALITY_UNAVAILABLE';
  const account = await tx.developerAccount.findUnique({ where:{userId} });
  if (!account || account.closedAt || account.fundingBlockedAt) return 'FUNDING_SUSPENDED';
  const cost = additionalCost(phase,account.unitMinor);
  const { spent, held } = await spend(tx, userId, key.id, at);
  if (!validLimit(key.monthlyLimitMinor) || spent + held + cost > key.monthlyLimitMinor) return 'KEY_BUDGET_EXCEEDED';
  if (fundingMode === 'prepaid') {
    return (await wallet(tx, userId)).available >= cost ? null : 'WALLET_INSUFFICIENT';
  }
  return postpaidBlocked(tx, userId, at, phase);
}
