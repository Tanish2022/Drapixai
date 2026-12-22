import { Router, type Request, type Response } from 'express';
import type { BillingCheckoutAttempt, Prisma, PrismaClient, TopUpOrder, User } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { hashBillingIdempotencyKey, normalizeBillingIdempotencyKey } from '../lib/billing';
import { lockBillingAccount } from '../lib/billing-lock';
import { runDatabaseTransaction } from '../lib/database-transaction';
import { lockAccountUsage } from '../lib/usage';
import { appendSecurityAuditInTransaction } from '../lib/audit-log';
import { getPlanAccessContext, releasedQuality } from '../lib/plans';
import { topUp } from '../lib/launch-offers.json';
import { renewalOffer } from '../lib/founders';
import { balances } from '../lib/subscription-credits';
import { matchesRazorpayAgreement } from '../lib/razorpay-evidence';
import {
  fetchRazorpayPayment, fetchRazorpaySubscription, razorpayCreditOrder, getRazorpayOffers,
  sandboxCommerceEnabled, scheduleRazorpayPlan, verifyRazorpayPlan, type RazorpaySubscription,
} from '../lib/razorpay';

type Tx = Prisma.TransactionClient;
type MerchantRequest = Request & { billingApiKey?: { userId: number } };
type Receipt = { id: string; type: string; createdAt: Date; digest: string };
type RecordReceipt = (db: Tx, event: Receipt, result: string, userId: number) => Promise<void>;
const pending = ['submitting','scheduled','reconcile'];
type Input = Record<string, unknown>;
class Conflict extends Error {}

// Test prices are explicit server settings, in minor units including tax.
// No fallback to monthly rates, historical examples or client-supplied prices.
export function sandboxUnit(currency: string) {
  if (!sandboxCommerceEnabled() || !['INR','USD'].includes(currency)) return null;
  const raw = process.env['DRAPIXAI_TEST_TOPUP_UNIT_' + currency];
  return raw && /^[1-9][0-9]{0,6}$/.test(raw) ? Number(raw) : null;
}

function current(user: User, now: Date) {
  return user.subscriptionProvider === 'razorpay' && !!user.subscriptionId &&
    ['starter','growth'].includes(user.planType) && getPlanAccessContext({ ...user, at: now }).active;
}

async function paidAccount(db: Tx, userId: number) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!current(user, new Date()) || !user.subscriptionId || !user.subscriptionCurrentPeriodEndsAt) {
    throw new Conflict('PAID_SUBSCRIPTION_REQUIRED');
  }
  const attempt = await db.billingCheckoutAttempt.findFirst({ where: {
    providerSessionId: user.subscriptionId, userId, provider: 'razorpay', renewalPaymentId: { not: null },
  } });
  if (!attempt || (attempt.currency !== 'INR' && attempt.currency !== 'USD')) throw new Conflict('PAYMENT_REQUIRED');
  return { user, subscriptionId: user.subscriptionId, periodEnd: user.subscriptionCurrentPeriodEndsAt, currency: attempt.currency, attempt };
}

export async function purchaseCredits(client: PrismaClient, userId: number, requestHash: string, input: Input) {
  const unit = typeof input.currency === 'string' ? sandboxUnit(input.currency) : null;
  const credits = input.credits;
  if (!unit || typeof credits !== 'number' || !Number.isSafeInteger(credits) || credits < topUp.minimum
    || credits * unit > 2147483647 || input.amountMinor !== credits * unit) throw new Conflict('INVALID_PACK_QUOTE');
  const claim = await runDatabaseTransaction(client, async db => {
    await lockBillingAccount(db, userId);
    const { user, subscriptionId, currency } = await paidAccount(db, userId);
    if (currency !== input.currency || user.subscriptionStatus !== 'active') throw new Conflict('TOP_UP_UNAVAILABLE');
    const previous = await db.topUpOrder.findUnique({ where: { userId_requestHash: {userId, requestHash} } });
    if (previous) {
      if (previous.credits !== credits || previous.amountMinor !== credits * unit || previous.currency !== currency
        || previous.subscriptionId !== subscriptionId) throw new Conflict('IDEMPOTENCY_CONFLICT');
      return { order: previous, create: false };
    }
    const order = await db.topUpOrder.create({ data: { userId, subscriptionId, requestHash, credits, currency,
      amountMinor: credits * unit, status: 'creating' } });
    await appendSecurityAuditInTransaction(db, { actorUserId: userId, actorRole:'brand_admin', action:'billing.razorpay.top_up',
      targetType:'top_up', targetId:order.id, metadata:{credits,currency,unit,mode:'test'} });
    return { order, create: true };
  });
  if (!claim.create) return claim.order;
  // Never repeat an ambiguous provider POST. A signed payment can recover
  // the binding from the unique receipt even if this write was interrupted.
  const id = claim.order.id;
  try {
    const providerOrderId = await razorpayCreditOrder(claim.order);
    await client.topUpOrder.updateMany({ where: { id, status:'creating' }, data:{ providerOrderId,status:'created' } });
  } catch {
    await client.topUpOrder.updateMany({ where: {id,status:'creating'}, data:{status:'reconcile'} });
  }
  return client.topUpOrder.findUniqueOrThrow({ where:{id} });
}

export async function reconcileCreditEvent(client: PrismaClient, body: any, event: Receipt, record: RecordReceipt) {
  if (!['order.paid','payment.captured','refund.processed'].includes(event.type) || !sandboxCommerceEnabled()) return false;
  const refund = event.type === 'refund.processed';
  const entity = body.payload?.payment?.entity;
  const paymentId = refund ? body.payload?.refund?.entity?.payment_id : entity?.id;
  if (typeof paymentId !== 'string' || !/^pay_[A-Za-z0-9]{1,64}$/.test(paymentId)) return false;
  let order: TopUpOrder | null = null;
  // A refund can win a race with the first capture. Bind it through the
  // provider order even when no payment reference has been stored yet.
  const refundPayment = refund ? await fetchRazorpayPayment(paymentId) : null;
  if (refundPayment) {
    order = await client.topUpOrder.findUnique({where:{paymentRef:paymentId}});
    if (!order && refundPayment.order_id) {
      order = await client.topUpOrder.findUnique({where:{providerOrderId:refundPayment.order_id}});
    }
  } else if (typeof entity?.order_id === 'string') {
    order = await client.topUpOrder.findUnique({where:{providerOrderId:entity.order_id}});
    if (!order) {
      const receipt = body.payload?.order?.entity?.receipt ?? entity.notes?.drapixai_pack;
      if (typeof receipt === 'string') order = await client.topUpOrder.findUnique({where:{id:receipt}});
    }
  }
  if (!order) return false;
  const payment = refundPayment ?? await fetchRazorpayPayment(paymentId);
  if (!payment.order_id || (!refund && payment.order_id !== entity.order_id)
    || (order.providerOrderId && payment.order_id !== order.providerOrderId)
    || payment.invoice_id || payment.walletCustomer !== undefined || !payment.captured
    || payment.amount !== order.amountMinor || payment.currency !== order.currency
    || (refund && !payment.amount_refunded) || (!payment.amount_refunded && payment.status !== 'captured')
    || payment.created_at <= 0 || payment.created_at * 1000 > event.createdAt.getTime()) throw Error('TOP_UP_PAYMENT_MISMATCH');
  const providerOrderId = await razorpayCreditOrder(order, payment.order_id);
  await runDatabaseTransaction(client, async db => {
    await lockBillingAccount(db, order.userId);
    await lockAccountUsage(db, order.userId);
    const latest = await db.topUpOrder.findUniqueOrThrow({where:{id:order.id}});
    if ((latest.paymentRef && latest.paymentRef !== paymentId) ||
      (latest.providerOrderId && latest.providerOrderId !== providerOrderId)) throw Error('TOP_UP_BINDING_CONFLICT');
    const user = await db.user.findUniqueOrThrow({where:{id:order.userId}});
    const now = new Date();
    const reversed = payment.amount_refunded > 0;
    let status = latest.status;
    if (reversed) {
      status = 'refunded';
      await db.subscriptionCreditPack.updateMany({where:{paymentRef:paymentId,userId:order.userId,
        OR:[{voidedAt:null},{voidedAt:{gt:now}}]},data:{voidedAt:now}});
    } else if (!latest.paymentRef) {
      // Use the provider's signed capture timestamp, never the retry time.
      const purchasedAt = event.createdAt;
      if (purchasedAt > now || purchasedAt.getTime() + 1000 < order.createdAt.getTime()) throw Error('TOP_UP_CLOCK_MISMATCH');
      if (user.subscriptionId !== order.subscriptionId || ['canceled','cancelled','expired'].includes(user.subscriptionStatus ?? '')
        || (user.subscriptionStatus === 'non_renewing' && !current(user,now))) status = 'forfeited';
      else {
        if (!current(user,now)) throw Error('TOP_UP_ACCOUNT_PENDING');
        status = 'paid';
      }
    }
    await record(db,event,'top_up_' + status,order.userId);
    await db.topUpOrder.update({where:{id:order.id},data:{providerOrderId,paymentRef:paymentId,status,
      ...(status === 'paid' && !latest.paymentRef ? { settledBy:event.id } : {})}});
  });
  return true;
}

// Keep original checkout consent immutable. Resolve only renewals against
// subsequent provider plans, using the billing period rather than wall time.
export async function renewalAgreement(db: Tx, attempt: BillingCheckoutAttempt, sub: RazorpaySubscription) {
  const changes = await db.subscriptionChange.findMany({ where:{userId:attempt.userId,subscriptionId:sub.id,
    status:{in:[...pending,'applied']}}, orderBy:{effectiveAt:'desc'},take:2 });
  const scheduled = changes.find(c=>c.status !== 'applied');
  const applied = changes.find(c=>c.status === 'applied');
  if (sub.has_scheduled_changes && !scheduled) throw Error('UNEXPECTED_SUBSCRIPTION_CHANGE');
  const next = scheduled && sub.plan_id === scheduled.providerPlanId;
  const change = next ? scheduled : applied;
  const ending = ['cancelled','completed','expired'].includes(sub.status);
  if (change && ((!ending && (!sub.current_start || sub.current_start * 1000 < change.effectiveAt.getTime()))
    || change.currency !== attempt.currency || !releasedQuality(change.quality))) throw Error('INVALID_RENEWAL_PERIOD');
  const agreement = change ? {...attempt, plan:change.plan, quality:change.quality, providerPlanId:change.providerPlanId,
    monthlyAmountMinor:change.amountMinor} : attempt;
  return { agreement, change: change ?? scheduled };
}

export async function scheduleSwitch(client: PrismaClient,userId:number,requestHash:string,input:Input) {
  if (!sandboxCommerceEnabled() || !releasedQuality(input.quality)) throw new Conflict('QUALITY_UNAVAILABLE');
  const base = getRazorpayOffers().find(o=>o.plan === input.plan && o.quality === input.quality && o.currency === input.currency);
  if (!base) throw new Conflict('INVALID_RENEWAL_QUOTE');
  const result = await runDatabaseTransaction(client,async db=>{
    await lockBillingAccount(db,userId);
    const {user,subscriptionId,periodEnd,currency,attempt} = await paidAccount(db,userId);
    const old = await db.subscriptionChange.findUnique({where:{userId_requestHash:{userId,requestHash}}});
    if (old) {
      if (old.subscriptionId !== subscriptionId || old.amountMinor !== input.amountMinor
        || old.currency !== base.currency || old.plan !== base.plan || old.quality !== base.quality
        || old.effectiveAt.toISOString() !== input.effectiveAt) throw new Conflict('IDEMPOTENCY_CONFLICT');
      return {row:old,send:false};
    }
    const award = await db.founderAward.findUnique({where:{userId}});
    const offer = renewalOffer(base,award,subscriptionId,periodEnd);
    if (!offer || offer.monthlyAmountMinor !== input.amountMinor) throw new Conflict('INVALID_RENEWAL_QUOTE');
    if (user.subscriptionStatus !== 'active' || offer.currency !== currency || input.effectiveAt !== periodEnd.toISOString()
      || (user.planType === offer.plan && user.subscriptionQuality === offer.quality)
      || await db.subscriptionChange.findFirst({where:{subscriptionId,OR:[{effectiveAt:periodEnd},{status:{in:pending}}]}})) {
      throw new Conflict('SWITCH_UNAVAILABLE');
    }
    const row = await db.subscriptionChange.create({data:{userId,subscriptionId,requestHash,effectiveAt:periodEnd,plan:offer.plan,
      quality:offer.quality,currency,amountMinor:offer.monthlyAmountMinor,providerPlanId:offer.planId,status:'submitting'}});
    await db.billingCheckoutAttempt.update({where:{id:attempt.id},data:{syncRevision:{increment:1}}});
    await appendSecurityAuditInTransaction(db,{actorUserId:userId,actorRole:'brand_admin',action:'billing.razorpay.schedule',
      targetType:'subscription_change',targetId:row.id,metadata:{plan:row.plan,quality:row.quality,currency,amountMinor:row.amountMinor,
        effectiveAt:periodEnd.toISOString()}});
    return {row,send:true,attempt,offer,customerId:user.subscriptionCustomerId};
  });
  if (!result.send || !result.attempt) return result.row;
  const row = result.row;
  let status = 'rejected';
  try {
    await verifyRazorpayPlan(result.offer);
    const before = await fetchRazorpaySubscription(row.subscriptionId);
    const {agreement} = await renewalAgreement(client,result.attempt,before);
    if (!matchesRazorpayAgreement(before,agreement) || !result.customerId || before.customer_id !== result.customerId
      || before.status !== 'active' || before.has_scheduled_changes || before.current_end !== row.effectiveAt.getTime()/1000) {
      throw Error('SUBSCRIPTION_CHANGED');
    }
    status = 'reconcile';
    await scheduleRazorpayPlan(row.subscriptionId,row.providerPlanId,row.effectiveAt);
    status = 'scheduled';
  } catch { /* A lost PATCH response is never permission to change local access. */ }
  await client.subscriptionChange.updateMany({where:{id:row.id,status:'submitting'},data:{status}});
  return client.subscriptionChange.findUniqueOrThrow({where:{id:row.id}});
}

export const commerceRouter = Router();
const run = (action:(req:MerchantRequest,res:Response,userId:number)=>Promise<unknown>) =>
  async (req:MerchantRequest,res:Response) => {
    if (!sandboxCommerceEnabled()) return res.status(503).json({error:'BILLING_UNAVAILABLE'});
    try { await action(req,res,req.billingApiKey!.userId); }
    catch (e) {
      if (e instanceof Conflict) return res.status(409).json({error:e.message});
      return res.status(503).json({error:'BILLING_PROVIDER_UNAVAILABLE'});
    }
  };

commerceRouter.get('/credits',run(async (_req,res,userId)=>{
  const {user,subscriptionId,periodEnd,currency}=await paidAccount(prisma,userId);
  const [lots,history,award,change]=await Promise.all([
    balances(prisma,userId,subscriptionId,new Date()),
    prisma.topUpOrder.findMany({where:{userId,subscriptionId},orderBy:{createdAt:'desc'},take:25}),
    prisma.founderAward.findUnique({where:{userId}}),
    prisma.subscriptionChange.findFirst({where:{userId,subscriptionId,status:{in:pending}},select:{plan:true,quality:true,effectiveAt:true,status:true,amountMinor:true}}),
  ]);
  const packs=await prisma.subscriptionCreditPack.findMany({where:{userId,subscriptionId,paymentRef:{in:history.flatMap(o=>o.paymentRef?[o.paymentRef]:[])}}});
  const active=user.subscriptionStatus==='active';
  return res.json({quality:user.subscriptionQuality,plan:user.planType,periodEnd,currency,change,
    available:lots.reduce((n,l)=>n+l.remaining,0),unit:active?sandboxUnit(currency):null,minimum:topUp.minimum,
    offers:active?getRazorpayOffers().filter(o=>o.currency===currency && (o.plan!==user.planType || o.quality!==user.subscriptionQuality))
      .map(o=>renewalOffer(o,award,subscriptionId,periodEnd)).filter(o=>o!==null)
      .map(({plan,quality,monthlyAmountMinor})=>({plan,quality,amountMinor:monthlyAmountMinor})):[],
    history:history.map(o=>{
      const pack=packs.find(p=>p.paymentRef===o.paymentRef);
      const remaining=lots.find(l=>l.packRef===o.paymentRef)?.remaining ?? 0;
      const status=pack?.voidedAt && pack.voidedAt<=new Date()?'forfeited':pack && pack.expiresAt<=new Date()?'expired':o.status;
      return {id:o.id,status:o.status==='refunded'?o.status:status,credits:o.credits,amountMinor:o.amountMinor,createdAt:o.createdAt,
        remaining,expiresAt:pack?.expiresAt,voidedAt:pack?.voidedAt};
    })});
}));

commerceRouter.get('/pay-top-up',run(async (req,res,userId)=>{
  const {subscriptionId,user}=await paidAccount(prisma,userId);
  if (user.subscriptionStatus !== 'active' || typeof req.query.id !== 'string') throw new Conflict('ORDER_UNAVAILABLE');
  const order=await prisma.topUpOrder.findFirst({where:{id:req.query.id,userId,subscriptionId,status:'created'}});
  if (!order?.providerOrderId) throw new Conflict('ORDER_UNAVAILABLE');
  return res.json({orderId:order.providerOrderId,keyId:process.env.DRAPIXAI_RAZORPAY_KEY_ID,
    amountMinor:order.amountMinor,currency:order.currency,credits:order.credits});
}));

for (const action of ['top-up','switch']) {
  commerceRouter.post('/'+action,run(async (req,res,userId)=>{
    const key=normalizeBillingIdempotencyKey(req.headers['idempotency-key']);
    if (!key || req.body?.confirm !== true) return res.status(400).json({error:'CONFIRMATION_REQUIRED'});
    const hash=hashBillingIdempotencyKey(action+':'+key);
    const row=action==='switch'?await scheduleSwitch(prisma,userId,hash,req.body):await purchaseCredits(prisma,userId,hash,req.body);
    return res.json({id:row.id,status:row.status});
  }));
}
