import cron from 'node-cron';
import type { PrismaClient } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { runDatabaseTransaction } from '../lib/database-transaction';
import { formatLogError } from '../lib/security';
import { sendTrialReminderEmail } from './emailer';
import { PUBLIC_TRIAL_PLAN, TRIAL_PLANS, PUBLIC_V1 } from '../lib/trial-terms';
import { recordedTrial } from '../lib/razorpay-evidence';
import { razorpayMode } from '../lib/razorpay';
import type { TrialRenewal } from './email-templates';

// Longer than the bounded SMTP timeouts. Each attempt owns a distinct row.
// Preserve historical claims whose delivery outcome cannot be reconstructed.
const claimEvent = 'trial_reminder_claim';
const blockingLogs = (now: Date) => [
  {event:claimEvent, status:{in:['claimed','sent']}},
  {event:claimEvent, status:'sending', createdAt:{gt:new Date(now.getTime()-10*60_000)}},
  {event:'trial_ending_soon', status:'sent'},
];
const reminderMs = PUBLIC_V1.reminderHours * 3600000;
const reminderWindow = (now: Date) => ({ gt: now, lte: new Date(now.getTime() + reminderMs) });

export const claimTrialReminder = (db: PrismaClient, userId: number, now: Date) => runDatabaseTransaction(db, async tx => {
  const [lock] = await tx.$queryRaw<Array<{ acquired: boolean }>>`SELECT pg_try_advisory_xact_lock(1730349239, ${userId}::integer) AS acquired`;
  if (!lock?.acquired) return null;
  const user = await tx.user.findFirst({
    where: { id: userId, planType: { in: TRIAL_PLANS }, trialExpiresAt: reminderWindow(now) },
    select: { id: true, email: true, planType: true, trialExpiresAt: true, subscriptionId:true, subscriptionPlan:true,
      subscriptionProvider:true, subscriptionStatus:true },
  });
  if (!user?.trialExpiresAt) return null;
  const windowStart = new Date(user.trialExpiresAt.getTime() - reminderMs);
  if (user.planType === PUBLIC_TRIAL_PLAN && user.subscriptionStatus !== 'trialing') return null;
  if (await tx.emailLog.findFirst({ where: { userId, createdAt: { gte: windowStart }, OR: blockingLogs(now) }, select: { id: true } })) return null;
  let renewal: TrialRenewal | undefined;
  if (user.subscriptionProvider === 'razorpay' && user.subscriptionStatus === 'trialing') {
    if (!user.subscriptionId || !user.subscriptionPlan) throw Error('TRIAL_CONTRACT_MISSING');
    const attempt = await tx.billingCheckoutAttempt.findFirst({
      where: { userId, provider:'razorpay', providerSessionId:user.subscriptionId, plan:user.subscriptionPlan,
        status:'completed', recurringStartAt:user.trialExpiresAt, trialPaymentId:{not:null}, trialInvoiceId:{not:null} },
    });
    if (!attempt || !attempt.monthlyAmountMinor || attempt.monthlyAmountMinor<1 ||
        !['starter','growth'].includes(attempt.plan) || !['INR','USD'].includes(attempt.currency || '')) throw Error('TRIAL_CONTRACT_MISSING');
    const contract = await recordedTrial(tx, attempt);
    if (user.planType === PUBLIC_TRIAL_PLAN && contract.version !== 'public-v1') {
      throw Error('TRIAL_CONSENT_MISMATCH');
    }
    // Unversioned sandbox agreements need an additional price and date check.
    if (!contract.version) {
      const audit = await tx.securityAuditLog.findFirst({
        where:{actorUserId:userId, action:'billing.razorpay.trial_consent', targetType:'billing_checkout',
          targetId:attempt.id, outcome:'success'}, select:{metadata:true}, orderBy:{id:'asc'},
      });
      const terms = audit?.metadata;
      if (!terms || typeof terms!=='object' || Array.isArray(terms) || terms.plan!==attempt.plan ||
          terms.currency!==attempt.currency || terms.monthlyAmountMinor!==attempt.monthlyAmountMinor ||
          terms.firstChargeAt!==user.trialExpiresAt.toISOString()) throw Error('TRIAL_CONSENT_MISMATCH');
    }
    if (attempt.quality !== 'standard' && attempt.quality !== 'hd') throw Error('TRIAL_CONTRACT_MISSING');
    renewal = {mode:razorpayMode(), quality:attempt.quality, plan:attempt.plan,
      currency:attempt.currency!, amountMinor:attempt.monthlyAmountMinor};
  }
  const claim = await tx.emailLog.create({
    data: { userId, email:'', event:claimEvent, status:'sending', createdAt:now }, select:{id:true},
  });
  return { claimId:claim.id, id:user.id, email:user.email, trialExpiresAt:user.trialExpiresAt, renewal };
});

// SMTP must stay outside the retrying database transaction. The sender also
// records acceptance independently, protecting a successful send if finalization fails.
export async function deliverTrialReminder(db: PrismaClient, userId: number, now: Date, send = sendTrialReminderEmail) {
  const claim = await claimTrialReminder(db,userId,now);
  if (!claim) return false;
  let accepted = false;
  try {
    const result = await send(claim.id,claim.email,claim.trialExpiresAt,claim.renewal);
    accepted = result.sent === true;
    return accepted;
  } finally {
    await db.emailLog.updateMany({
      where:{id:claim.claimId,userId,event:claimEvent,status:'sending'},
      data:{status:accepted ? 'sent' : 'failed'},
    });
  }
}

export const startTrialNotifications = () => {
  cron.schedule('*/5 * * * *', async () => {
    try {
      const now = new Date();
      const users = await prisma.user.findMany({
        where: { planType: { in: TRIAL_PLANS }, trialExpiresAt: reminderWindow(now),
          emailLogs: {none:{createdAt:{gte:new Date(now.getTime()-reminderMs)},OR:blockingLogs(now)}} },
        select: { id: true }, orderBy: {trialExpiresAt:'asc'},
      });
      for (const { id } of users) {
        try {
          await deliverTrialReminder(prisma,id,new Date());
        } catch (error) {
          console.error('Trial reminder unavailable:', formatLogError(error));
        }
      }
    } catch (error) {
      console.error('Trial reminder job failed:', formatLogError(error));
    }
  }, { timezone: 'UTC' });
};
