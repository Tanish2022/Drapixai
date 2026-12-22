import { createHash, verify, type KeyObject } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { runDatabaseTransaction } from './database-transaction';
import { wallet, validLimit } from './developer-spend';
import { developer } from './launch-offers.json';
import { fetchRazorpayPayment, getRazorpayAccountId, razorpayMode } from './razorpay';
import { lockAccountUsage } from './usage';

// Private reconciliation boundary, never an HTTP handler. An independent
// operator verifies provider records and signs *sandbox* statements. This
// worker has a verification key only. It cannot collect or return money.
type Entry = {
  version: 1; environment: 'sandbox'; database: string; eventRef: string;
  operationRef: string; signedAt: number; userId: number; customerId: string;
} & (
  | {kind:'deposit'; provider:'razorpay'; mode:'test'; accountId:string; amountMinor:number; sourceRef:string; currency:'INR'|'USD'}
  | {kind:'chargeback'|'refund'; amountMinor:number; sourceRef:string; currency:'INR'|'USD'}
  | {kind:'mandate'; revision:number; validUntil:number}
  | {kind:'revocation'; revision:number}
  | {kind:'closure'}
);
const ref = (v: unknown) => typeof v==='string' && /^[a-zA-Z0-9_-]{6,96}$/.test(v);
const positive = (n:unknown) => validLimit(n) && n>0;

function decode(body:Buffer, signature:Buffer, key:KeyObject):Entry {
  if (!body.length || body.length>4096 || key.type!=='public' || key.asymmetricKeyType!=='ed25519' ||
      signature.length!==64 || !verify(null,body,key,signature)) throw Error('UNVERIFIED_STATEMENT');
  const e=JSON.parse(body.toString('utf8'));
  if (e?.version!==1 || e.environment!=='sandbox' || typeof e.database!=='string' ||
      !Number.isSafeInteger(e.signedAt) || !positive(e.userId) || !ref(e.customerId) ||
      !ref(e.eventRef) || !ref(e.operationRef)) throw Error('INVALID_STATEMENT');
  const fields=['version','environment','database','signedAt','userId','customerId','eventRef','operationRef','kind'];
  switch (e.kind) {
    case 'deposit':
    case 'refund':
    case 'chargeback':
      fields.push('currency','sourceRef','amountMinor');
      if (!ref(e.sourceRef) || (e.currency!=='INR' && e.currency!=='USD') || !positive(e.amountMinor)) throw Error('INVALID_AMOUNT');
      if (e.kind==='deposit') {
        fields.push('provider','mode','accountId');
        if (e.amountMinor < developer.minimumMinor[e.currency as 'INR'|'USD']) throw Error('INVALID_AMOUNT');
        if (e.provider!=='razorpay' || e.mode!=='test' || !/^pay_[a-zA-Z0-9]{1,64}$/.test(e.sourceRef) ||
            razorpayMode()!=='test' || e.accountId!==getRazorpayAccountId()) throw Error('INVALID_PROVIDER');
      }
      break;
    case 'mandate':
    case 'revocation':
      fields.push('revision');
      if (!positive(e.revision)) throw Error('INVALID_REVISION');
      if (e.kind==='mandate') {
        fields.push('validUntil');
        if (!Number.isSafeInteger(e.validUntil) || e.validUntil<=e.signedAt ||
            !Number.isFinite(new Date(e.validUntil).getTime())) throw Error('INVALID_MANDATE');
      }
      break;
    case 'closure': break;
    default: throw Error('INVALID_STATEMENT');
  }
  if (Object.keys(e).some(k=>!fields.includes(k))) throw Error('INVALID_STATEMENT');
  return e;
}

export async function reconcileFunding(db:PrismaClient, body:Buffer, signature:Buffer, key:KeyObject) {
  if (process.env.DRAPIXAI_API_ENVIRONMENT!=='sandbox') throw Error('SANDBOX_REQUIRED');
  const e=decode(body,signature,key);
  // Redelivery with a new transport ID or signing time may not change economics.
  const entries=Object.entries(e).filter(([k])=>k!=='signedAt' && k!=='eventRef').sort(([a],[b])=>a.localeCompare(b));
  const bodyHash=createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  // No provider request while holding a DB lock. Repeat authorization and
  // deduplication after the read, including on a transaction retry.
  const apply = (verified:boolean) => runDatabaseTransaction(db,async tx=>{
    const [connection]=await tx.$queryRaw<{name:string;role:string;now:Date}[]>
      `SELECT current_database()::text AS name, current_user::text AS role, clock_timestamp() AS now`;
    if (connection.role!=='drapixai_staging_funding' || connection.name!==e.database ||
        !(connection.name==='drapixai_staging' || (process.env.NODE_ENV==='test' && connection.name==='drapixai_billing_test'))) {
      throw Error('FUNDING_DATABASE_UNAVAILABLE');
    }
    const now=connection.now;
    if (Math.abs(now.getTime()-e.signedAt)>300000) throw Error('STALE_STATEMENT');
    const userId=e.userId;
    await lockAccountUsage(tx,userId);
    const prior=await tx.developerFundingEvent.findMany({where:{OR:[
      {eventRef:e.eventRef},{operationRef:e.operationRef},
    ]}});
    if (prior.length) {
      if (prior.length!==1 || prior[0].bodyHash!==bodyHash) throw Error('FUNDING_EVENT_CONFLICT');
      return 'duplicate';
    }
    if (!await tx.user.findFirst({where:{id:userId,customerId:e.customerId,planType:'api_metered'},select:{id:true}})) throw Error('INVALID_ACCOUNT');
    if (e.kind==='deposit' && !verified) return 'verify';
    // A developer can register a mandate before creating their first key.
    await tx.$executeRaw`INSERT INTO "DeveloperAccount" ("userId") VALUES (${userId}) ON CONFLICT DO NOTHING`;
    const account=await tx.developerAccount.findUniqueOrThrow({where:{userId}});
    if ((account.closedAt || account.fundingBlockedAt) && !['refund','chargeback','revocation'].includes(e.kind)) {
      throw Error('FUNDING_SUSPENDED');
    }
    if ('currency' in e && account.currency!==e.currency) throw Error('CURRENCY_MISMATCH');
    switch(e.kind) {
      case 'deposit':
        await tx.$executeRaw`INSERT INTO "WalletDeposit" ("paymentRef","userId","amountMinor","currency")
          VALUES (${e.sourceRef},${userId},${e.amountMinor},${e.currency})`;
        break;
      case 'chargeback':
      case 'refund': {
        const deposit=await tx.walletDeposit.findFirst({where:{userId,paymentRef:e.sourceRef}});
        if (!deposit || deposit.amountMinor-deposit.reversedMinor<e.amountMinor) throw Error('INVALID_REVERSAL');
        if (e.kind==='refund') {
          if (!account.closedAt || account.fundingBlockedAt || (await wallet(tx,userId)).available<e.amountMinor) {
            throw Error('REFUND_NOT_ELIGIBLE');
          }
        } else {
          // Contain a dispute even if part of this deposit has already been used.
          await tx.developerAccount.update({where:{userId},data:{fundingBlockedAt:now,mandateValidUntil:null}});
        }
        await tx.walletDeposit.update({where:{paymentRef:e.sourceRef},data:{reversedMinor:{increment:e.amountMinor}}});
        break;
      }
      case 'closure':
        if (await tx.usageReservation.count({where:{userId,status:'reserved'}}) ||
            await tx.apiUsageBill.count({where:{userId,paidAt:null}})) throw Error('CLOSURE_PENDING');
        await tx.developerAccount.update({where:{userId},data:{closedAt:now,mandateValidUntil:null}});
        break;
      case 'revocation':
      case 'mandate':
        if (e.revision<=account.mandateRevision) throw Error('STALE_MANDATE');
        if (e.kind==='mandate' && e.validUntil<=now.getTime()) throw Error('INVALID_MANDATE');
        await tx.developerAccount.update({where:{userId},data:{mandateRevision:e.revision,
          mandateValidUntil:e.kind==='mandate'?new Date(e.validUntil):null}});
        break;
    }
    await tx.developerFundingEvent.create({data:{
      eventRef:e.eventRef,operationRef:e.operationRef,bodyHash,userId,kind:e.kind,currency:account.currency,
      ...('amountMinor' in e && {amountMinor:e.amountMinor,sourceRef:e.sourceRef}),
    }});
    return 'recorded';
  });
  const outcome = await apply(false);
  if (outcome !== 'verify' || e.kind !== 'deposit') return outcome;
  const payment = await fetchRazorpayPayment(e.sourceRef);
  if (payment.status!=='captured' || !payment.captured || payment.amount_refunded!==0 || payment.invoice_id ||
      payment.walletCustomer!==e.customerId || payment.currency!==e.currency || payment.amount!==e.amountMinor) {
    throw Error('PAYMENT_MISMATCH');
  }
  return apply(true);
}
