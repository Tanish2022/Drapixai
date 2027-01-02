import type { FounderAward, Prisma, PrismaClient, SubscriptionChange } from '@prisma/client';
import { appendSecurityAuditInTransaction } from './audit-log';
import { registrationClosed } from './edge-control';
import { lockBillingAccount } from './billing-lock';
import { DatabaseLockBusy, runDatabaseTransaction } from './database-transaction';
import { anniversary, founderInvitation, type Tier } from './launch-pricing';
import { founders } from './launch-offers.json';
import { trialIdentities } from './store-ownership';
import { founderOffer, getRazorpayOffers, type RazorpayOffer } from './razorpay';
import type { RazorpayEvidence } from './razorpay-evidence';

const grace = founders.graceHours * 3600000;
type Tx = Prisma.TransactionClient;

// This completes public registration after email and store verification.
// Only the trusted eligibility import can issue an invitation or set its rank.
export async function registerFounder(client: PrismaClient, userId: number, tier: Tier) {
  if (registrationClosed() ||
      process.env.DRAPIXAI_FOUNDER_REGISTRATION_ENABLED !== '1') return {error:'REGISTRATION_CLOSED'};
  if (!['starter','growth','enterprise'].includes(tier)) return {error:'INVALID_PLAN'};
  return runDatabaseTransaction(client, async db => {
    await lockBillingAccount(db,userId);
    const [lock] = await db.$queryRaw<{acquired:boolean}[]>
      `SELECT pg_try_advisory_xact_lock(1730349238, -1) AS acquired`;
    if (!lock.acquired) throw new DatabaseLockBusy();
    const invitation = await db.founderInvitation.findUnique({where:{userId},include:{award:true,user:{select:{
      emailVerifiedAt:true, verifiedStoreDomain:true, storeVerifiedAt:true, planType:true,
      selectedPlan:true, subscriptionId:true, role:true,
    }}}});
    if (!invitation?.user.emailVerifiedAt) return {error:'INVITATION_REQUIRED'};
    const {user,award} = invitation;
    const shops = await db.shopifyInstallation.findMany({where:{userId,status:'active',uninstalledAt:null},
      select:{shopDomain:true,primaryDomain:true}});
    const hashes = trialIdentities(user,shops);
    if (!hashes.includes(invitation.storeHash)) return {error:'STORE_VERIFICATION_REQUIRED'};
    if (award) return founderPercent(award,tier,'standard',new Date()) > 0
      ? {slot:award.slot,cohort:award.cohort} : {error:'FOUNDER_ALREADY_REGISTERED'};
    if (user.planType !== 'none' || user.subscriptionId || (user.selectedPlan && user.selectedPlan !== tier)
        || await db.billingCheckoutAttempt.count({where:{userId}})) return {error:'REGISTRATION_ONLY'};
    const [{now}] = await db.$queryRaw<{now:Date}[]>`SELECT clock_timestamp() AS now`;
    const invite = founderInvitation(invitation.rank,invitation.issuedAt,true,true);
    if (now < invite.issuedAt || now >= invite.expiresAt) return {error:'INVITATION_EXPIRED'};
    if (await db.founderStore.count({where:{storeHash:{in:hashes}}})) return {error:'STORE_ALREADY_REGISTERED'};
    // Forfeited/expired awards still occupy their slot. No recycling on cancellation.
    const slot = 1 + await db.founderAward.count();
    if (slot > founders.slots) return {error:'FOUNDER_SOLD_OUT'};
    await db.founderAward.create({data:{slot,userId,tier,registeredAt:now,cohort:invite.offer,
      stores:{create:hashes.map(storeHash=>({storeHash}))}}});
    await appendSecurityAuditInTransaction(db,{actorUserId:userId,actorRole:user.role,
      action:'billing.founder_registered',targetType:'founder_slot',targetId:slot,
      metadata:{tier,cohort:invite.offer,slot}});
    return {slot,cohort:invite.offer};
  });
}

export function founderPercent(award: FounderAward, tier: string, quality: 'standard'|'hd', at: Date) {
  if (!Number.isFinite(at.getTime()) || at < award.registeredAt || award.tier !== tier ||
    award.forfeitedAt || (award.endsAt && at >= award.endsAt)
    || (award.dueAt && at.getTime() >= award.dueAt.getTime()+grace)) return 0;
  return award.cohort === 'original' ? founders.original : founders[quality];
}

// The current period remains untouched. Price the next one at its boundary,
// including the original expiry date and cohort, even when quality changes.
export function renewalOffer(base:RazorpayOffer, award:FounderAward|null, subscriptionId:string, at:Date) {
  if (!award || award.subscriptionId !== subscriptionId) return base;
  const rate = founderPercent(award,base.plan,base.quality,at);
  return rate ? founderOffer(base,rate) : base;
}

export async function registrationOffers(db:Tx,userId:number,identities?:string[]) {
  const offers = getRazorpayOffers();
  const award = await db.founderAward.findUnique({where:{userId},include:{invitation:true}});
  if (!award || award.forfeitedAt) return offers;
  if (award.subscriptionId || (identities && !identities.includes(award.invitation.storeHash))) return [];
  return offers.filter(row=>row.plan===award.tier)
    .map(row=>founderOffer(row,founderPercent(award,row.plan,row.quality,new Date())))
    .filter((row):row is RazorpayOffer=>row!==null);
}

// Caller holds the account lock. Anchor grace to the agreed due date, never
// webhook arrival. Replays of a paid period cannot move the deadline.
export async function syncFounder(db: Tx, userId:number, tier:string, subscriptionId:string,
  start:Date, cancelled:boolean, evidence:RazorpayEvidence, change?:SubscriptionChange) {
  const award = await db.founderAward.findUnique({where:{userId}});
  if (!award || (award.subscriptionId && award.subscriptionId !== subscriptionId)) return true;
  // Only a provider-matched, paid plan change can detach a founder award.
  // The original award stays immutable after forfeiture, including on replay.
  const matched = change && change.userId === userId && change.subscriptionId === subscriptionId
    && ['submitting','scheduled','reconcile','applied'].includes(change.status)
    && change.plan === tier && award.subscriptionId === subscriptionId;
  if (matched && award.forfeitedAt && await db.subscriptionChange.findFirst({
    where:{userId,subscriptionId,status:'applied',plan:{not:award.tier},effectiveAt:award.forfeitedAt},
    select:{id:true},
  })) return true;
  if (award.tier !== tier) {
    if (!matched || award.forfeitedAt || !evidence.renewal ||
        change.effectiveAt.getTime() !== award.dueAt?.getTime() ||
        evidence.renewal.start.getTime() !== change.effectiveAt.getTime() ||
        evidence.renewal.end <= change.effectiveAt || evidence.renewal.paidAt < change.effectiveAt) return false;
    await db.founderAward.update({where:{userId},data:{forfeitedAt:change.effectiveAt}});
    return true;
  }
  if (award.forfeitedAt) {
    // A redelivery can confirm a paid-through period, never extend it.
    return !evidence.renewal || !!(award.dueAt && evidence.renewal.end <= award.dueAt);
  }
  if (!award.subscriptionId && !evidence.trial) return false;
  const due = award.dueAt ?? start;
  const renewal = evidence.renewal;
  const current = renewal && renewal.start.getTime() === due.getTime() && renewal.end > due ? renewal : null;
  const deadline = new Date(due.getTime()+grace);
  const now = new Date();
  const endsAt = award.endsAt ?? anniversary(start,founders.months);
  const late = (current?.paidAt ?? now) >= deadline;
  const extendsPeriod = !!renewal && renewal.end > due;
  const accepted = !extendsPeriod || (!!current && !late && current.start < endsAt);
  await db.founderAward.update({where:{userId},data:{
    subscriptionId, startsAt:award.startsAt ?? start, endsAt,
    dueAt:accepted && current ? current.end : due,
    forfeitedAt:cancelled ? now : late ? deadline : null,
  }});
  return accepted;
}
