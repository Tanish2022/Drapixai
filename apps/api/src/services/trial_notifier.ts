import cron from 'node-cron';
import type { PrismaClient } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { runDatabaseTransaction } from '../lib/database-transaction';
import { formatLogError } from '../lib/security';
import { sendTrialReminderEmail } from './emailer';
import { PUBLIC_TRIAL_PLAN, TRIAL_PLANS, PUBLIC_V1 } from '../lib/trial-terms';
import { recordedTrial } from '../lib/razorpay-evidence';

const DAY_MS = 24 * 60 * 60 * 1000;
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
  const event = 'trial_reminder_claim';
  const windowStart = new Date(user.trialExpiresAt.getTime() - reminderMs);
  if (user.planType === PUBLIC_TRIAL_PLAN && user.subscriptionStatus !== 'trialing') return null;
  if (await tx.emailLog.findFirst({ where: { userId, event, createdAt: { gte: windowStart } }, select: { id: true } })) return null;
  let renewal;
  if (user.subscriptionProvider === 'razorpay' && user.subscriptionStatus === 'trialing') {
    if (!user.subscriptionId || !user.subscriptionPlan) throw Error('TRIAL_CONTRACT_MISSING');
    const attempt = await tx.billingCheckoutAttempt.findFirst({
      where: { userId, provider:'razorpay', providerSessionId:user.subscriptionId, plan:user.subscriptionPlan,
        status:'completed', recurringStartAt:user.trialExpiresAt, trialPaymentId:{not:null}, trialInvoiceId:{not:null} },
    });
    if (!attempt || !attempt.monthlyAmountMinor || attempt.monthlyAmountMinor<1 ||
        !['starter','growth'].includes(attempt.plan) || !['INR','USD'].includes(attempt.currency || '')) throw Error('TRIAL_CONTRACT_MISSING');
    if (user.planType === PUBLIC_TRIAL_PLAN && (await recordedTrial(tx, attempt)).version !== 'public-v1') {
      throw Error('TRIAL_CONSENT_MISMATCH');
    }
    const audit = await tx.securityAuditLog.findFirst({
      where:{actorUserId:userId, action:'billing.razorpay.trial_consent', targetType:'billing_checkout',
        targetId:attempt.id, outcome:'success'}, select:{metadata:true}, orderBy:{id:'asc'},
    });
    const terms = audit?.metadata;
    if (!terms || typeof terms!=='object' || Array.isArray(terms) || terms.plan!==attempt.plan ||
        terms.currency!==attempt.currency || terms.monthlyAmountMinor!==attempt.monthlyAmountMinor ||
        terms.firstChargeAt!==user.trialExpiresAt.toISOString()) throw Error('TRIAL_CONSENT_MISMATCH');
    renewal = {plan:attempt.plan, currency:attempt.currency!, amountMinor:attempt.monthlyAmountMinor};
  }
  // Claim before SMTP. A timeout may mean the provider already accepted the message.
  await tx.emailLog.create({ data: { userId, email: '', event, status: 'claimed', createdAt: now } });
  return { id:user.id, email:user.email, trialExpiresAt:user.trialExpiresAt, renewal };
});

export const startTrialNotifications = () => {
  cron.schedule('*/5 * * * *', async () => {
    try {
      const users = await prisma.user.findMany({
        where: { planType: { in: TRIAL_PLANS }, trialExpiresAt: reminderWindow(new Date()),
          emailLogs: {none:{event:'trial_reminder_claim',createdAt:{gte:new Date(Date.now()-2*DAY_MS)}}} },
        select: { id: true }, orderBy: {trialExpiresAt:'asc'},
      });
      for (const { id } of users) {
        try {
          const claimed = await claimTrialReminder(prisma, id, new Date());
          if (!claimed) continue;
          await sendTrialReminderEmail(claimed.id, claimed.email, claimed.trialExpiresAt, claimed.renewal);
        } catch (error) {
          console.error('Trial reminder unavailable:', formatLogError(error));
        }
      }
    } catch (error) {
      console.error('Trial reminder job failed:', formatLogError(error));
    }
  }, { timezone: 'UTC' });
};
