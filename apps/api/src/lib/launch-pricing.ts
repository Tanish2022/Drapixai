// Server-side quotation rules for private rehearsal only. Never trust browser
// amounts, waitlist ranks, payment dates or operating costs at checkout.
import type { Quality } from './subscription-credits';

export type Tier = 'starter' | 'growth' | 'enterprise';
type Offer = 'original' | 'revised';
const hours72 = 72 * 3600000;
const positive = (n:number) => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;
export function anniversary(original: Date, months: number) {
  if (!Number.isFinite(original.getTime()) || !Number.isSafeInteger(months) || months < 1) throw Error('INVALID_ANNIVERSARY');
  const next = new Date(original);
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  const last = new Date(next);
  last.setUTCMonth(next.getUTCMonth()+1,0);
  next.setUTCDate(Math.min(original.getUTCDate(),last.getUTCDate()));
  return next;
}

export function founderInvitation(rank: number, issuedAt:Date, verifiedOwner:boolean, registrationOpen:boolean) {
  if (!positive(rank) || !verifiedOwner || !registrationOpen || !Number.isFinite(issuedAt.getTime())) throw Error('INELIGIBLE_INVITATION');
  const offer:Offer = rank<=20 ? 'original' : 'revised';
  return { offer, issuedAt, expiresAt:new Date(issuedAt.getTime()+hours72) };
}

type Invite = ReturnType<typeof founderInvitation>;
export function acceptInvitation(invite:Invite, paidAt:Date, tier:Tier, subscriptionId:string) {
  if (!(paidAt>=invite.issuedAt && paidAt<invite.expiresAt) || !subscriptionId.trim()) throw Error('INVALID_ACCEPTANCE');
  return { tier, subscriptionId, offer:invite.offer, paidAt, endsAt:anniversary(paidAt,12),
    endedAt:null as Date|null, firstMissedRenewal:null as Date|null };
}
type Award = ReturnType<typeof acceptInvitation>;
export function afterRenewal(award:Award, at:Date, paid:boolean) {
  if (!Number.isFinite(at.getTime()) || at<award.paidAt || (award.firstMissedRenewal && at<award.firstMissedRenewal)) throw Error('INVALID_RENEWAL');
  if (award.endedAt) return award;
  const first = award.firstMissedRenewal;
  if (first && at.getTime() >= first.getTime()+hours72) return { ...award, endedAt:new Date(first.getTime()+hours72) };
  return { ...award, firstMissedRenewal:paid ? null : first ?? at };
}

export function founderRate(award:Award|null, at:Date, tier:Tier, mode:Quality, subscriptionId:string) {
  if (!award || !(at>=award.paidAt && at<award.endsAt) || (award.endedAt && at>=award.endedAt) ||
      award.tier!==tier || award.subscriptionId!==subscriptionId) return 0;
  return award.offer==='original' ? 25 : mode==='standard' ? 20 : 15;
}

type Rate = { priceMinor:number; quota:number; generationMs:number; directCostAtFullQuotaMinor:number; minMarginBps:number };
export function quoteRenewal(terms:{
  tier:Tier; mode:Quality; rates:Partial<Record<Quality,Rate>>; award:Award|null; subscriptionId:string;
  renewsAt:Date; itemizedGpuMinor?:number;
}) {
  const {tier,mode,rates,award,subscriptionId,renewsAt} = terms;
  const rate = rates[mode], gpu = terms.itemizedGpuMinor ?? 0;
  if (!rate || ![rate.priceMinor,rate.quota,rate.generationMs,rate.directCostAtFullQuotaMinor].every(positive) ||
      !Number.isFinite(renewsAt.getTime()) || !positive(rate.minMarginBps) || rate.minMarginBps>=10000) throw Error('BENCHMARK_OR_MARGIN_MISSING');
  if (!Number.isSafeInteger(gpu) || gpu<0 || gpu>rate.priceMinor || (tier!=='enterprise' && gpu)) throw Error('INVALID_RENTAL');
  const floor = tier==='enterprise' ? Math.max(rate.minMarginBps,4000) : rate.minMarginBps;
  const discount = (percent:number) => Math.round((rate.priceMinor-gpu)*percent/100);
  // Reject unprofitable prices even for prospects without a founder award.
  const minimumNet = rate.priceMinor-discount(25);
  if (rate.directCostAtFullQuotaMinor*10000 > minimumNet*(10000-floor)) throw Error('MARGIN_BELOW_FLOOR');
  const percent = founderRate(award,renewsAt,tier,mode,subscriptionId);
  return {mode,tier,quota:rate.quota,generationMs:rate.generationMs,regularMinor:rate.priceMinor,percent,
    discountMinor:discount(percent),totalMinor:rate.priceMinor-discount(percent),effectiveAt:renewsAt};
}

export function postpaidCeiling(paidCycles:number, limits:readonly number[]) {
  if (!Number.isSafeInteger(paidCycles) || paidCycles<0 || limits.length!==4 ||
      !limits.every((v,i)=>positive(v) && (!i || v>=limits[i-1]))) throw Error('LIMIT_SCHEDULE_REQUIRED');
  return limits[paidCycles>=6?3:paidCycles>=3?2:paidCycles>=1?1:0];
}
