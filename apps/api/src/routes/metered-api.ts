import { Request, Router } from 'express';
import { prisma } from '../lib/prisma';
import { runDatabaseTransaction } from '../lib/database-transaction';
import { lockBillingAccount } from '../lib/billing-lock';
import { lockAccountUsage } from '../lib/usage';
import { appendSecurityAuditInTransaction } from '../lib/audit-log';
import { meteredEnabled, meteredPeriod, meteredRate } from '../lib/metered-api';
import { isRazorpayBillingEnabled, monthlyBillPaymentLink } from '../lib/razorpay';

const router = Router();
type BillingRequest = Request & { billingApiKey?: { userId: number } };

router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
router.get('/', async (req: BillingRequest, res) => {
  const userId = req.billingApiKey!.userId;
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { planType: true, customerId: true } });
  const period = meteredPeriod();
  const current = await prisma.apiUsageBill.findUnique({ where: { userId_periodStart: { userId, periodStart: period.periodStart } } });
  const bills = await prisma.apiUsageBill.findMany({ where: { userId, issuedAt: { not: null } },
    orderBy: { periodStart: 'desc' }, take: 24,
    select: { id: true, periodStart: true, periodEnd: true, units: true, amountMinor: true, issuedAt: true, paidAt: true, refundedMinor: true } });
  return res.json({ enrolled: user.planType === 'api_metered', enabled: meteredEnabled(), customerId: user.customerId,
    testPayments: isRazorpayBillingEnabled(), unitAmountMinor: meteredRate, currency: 'INR',
    current: { ...period, units: current?.units ?? 0, amountMinor: current?.amountMinor ?? 0 }, bills });
});

router.post('/pay', async (req: BillingRequest, res) => {
  if (!isRazorpayBillingEnabled()) return res.status(503).json({ error: 'BILLING_UNAVAILABLE' });
  if (typeof req.body?.billId !== 'string') return res.status(400).json({ error: 'BILL_ID_REQUIRED' });
  const bill = await prisma.apiUsageBill.findFirst({ where: { id: req.body.billId,
    userId: req.billingApiKey!.userId, issuedAt: { not: null }, paidAt: null } });
  if (!bill) return res.status(404).json({ error: 'UNPAID_BILL_NOT_FOUND' });
  const url = await monthlyBillPaymentLink(bill.id, bill.amountMinor);
  return res.json({ url });
});

router.post('/enroll', async (req: BillingRequest, res) => {
  if (!meteredEnabled()) return res.status(503).json({ error: 'METERED_ENROLLMENT_CLOSED' });
  if (req.body?.consent !== true || req.body?.unitAmountMinor !== meteredRate || req.body?.currency !== 'INR') {
    return res.status(400).json({ error: 'METERED_TERMS_REQUIRED' });
  }
  const userId = req.billingApiKey!.userId;
  const outcome = await runDatabaseTransaction(prisma, async db => {
    await lockBillingAccount(db, userId);
    await lockAccountUsage(db, userId);
    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.emailVerifiedAt) return 'VERIFY_EMAIL_FIRST';
    if (user.planType === 'api_metered') return null;
    if (user.subscriptionId || !['none', 'expired', 'canceled'].includes(user.planType)
      || await db.billingCheckoutAttempt.count({ where: { userId, status: { in: ['creating','created','reconcile','failed'] } } })) {
      return 'BILLING_PLAN_CONFLICT';
    }
    await db.user.update({ where: { id: userId }, data: { planType: 'api_metered' } });
    await appendSecurityAuditInTransaction(db, { actorUserId: userId, actorRole: user.role,
      action: 'billing.metered_enrolled', targetType: 'user', targetId: userId,
      metadata: { currency: 'INR', unitAmountMinor: meteredRate, billingDay: 1, timeZone: 'Asia/Kolkata' } });
    return null;
  });
  return outcome ? res.status(409).json({ error: outcome }) : res.json({ enrolled: true });
});
export default router;
