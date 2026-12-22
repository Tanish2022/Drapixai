import { createHash } from 'node:crypto';
import { TRIAL_PLANS } from './trial-terms';
import type { Prisma } from '@prisma/client';
import { parse } from 'parse5';
import { getDomain } from 'tldts';
import { normalizePublicDomain } from './remote-fetch';
import { DatabaseLockBusy } from './database-transaction';

export function storeHost(raw: string) {
  const host = normalizePublicDomain(raw);
  const parsed = new URL(/^https?:\/\//i.test(raw.trim()) ? raw : 'https://' + raw.trim());
  if (parsed.port || host.length > 253 || !host.split('.').every(label =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    !getDomain(host, { allowPrivateDomains: true }) || host === 'myshopify.com') {
    throw new Error('INVALID_DOMAIN');
  }
  return host;
}

// A store owns its registrable domain. Hosted Shopify stores do not own
// myshopify.com, so group only aliases underneath the same shop.
export function storeIdentity(raw: string) {
  const host = storeHost(raw);
  return host.endsWith('.myshopify.com') ? host.split('.').slice(-3).join('.') :
    getDomain(host, { allowPrivateDomains: true })!;
}

export function matchesOwnershipTag(html: string, token: string) {
  if (!token) return false;
  const root = parse(html).childNodes.find(node => node.nodeName === 'html');
  if (!root || !('childNodes' in root)) return false;
  const head = root.childNodes.find(node => node.nodeName === 'head');
  if (!head || !('childNodes' in head)) return false;
  return head.childNodes.some(node => node.nodeName === 'meta' && 'attrs' in node &&
    node.attrs.some(a => a.name === 'name' && a.value === 'drapixai-domain-verification') &&
    node.attrs.some(a => a.name === 'content' && a.value === token));
}

type Store = { verifiedStoreDomain: string | null; storeVerifiedAt: Date | null };
type Shop = { shopDomain: string; primaryDomain: string | null };
export function trialIdentities(user: Store, installations: Shop[]) {
  const domains: string[] = [];
  if (user.storeVerifiedAt && user.verifiedStoreDomain) domains.push(user.verifiedStoreDomain);
  for (const shop of installations) {
    domains.push(shop.shopDomain);
    if (shop.primaryDomain) domains.push(shop.primaryDomain);
  }
  return [...new Set(domains.map(raw =>
    createHash('sha256').update('drapixai-store-trial-v1:' + storeIdentity(raw)).digest('hex')))].sort();
}

// Call inside the checkout transaction, after acquiring the billing account lock.
// A second workspace can race for the same parent domain. Lock every alias in
// stable order and read the prior attempts only after all locks are acquired.
export async function trialAvailable(db: Prisma.TransactionClient, hashes: string[]) {
  if (!hashes.length) return false;
  for (const hash of hashes) {
    const [lock] = await db.$queryRaw<{ acquired: boolean }[]>
      `SELECT pg_try_advisory_xact_lock(hashtext('store-trial'), hashtext(${hash})) AS acquired`;
    if (!lock.acquired) throw new DatabaseLockBusy();
  }
  const blocked = await db.$queryRaw<{ present: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "StoreTrialClaim" c LEFT JOIN "BillingCheckoutAttempt" a ON a.id = c."attemptId"
      WHERE c."storeHash" = ANY(${hashes}::text[])
        AND (a.id IS NULL OR a.status <> 'ended' OR a."expiresAt" > CURRENT_TIMESTAMP OR a."trialInvoiceId" IS NOT NULL OR a."trialPaymentId" IS NOT NULL)
    ) AS present`;
  return !blocked[0].present;
}

export async function sameTrialStore(db: Prisma.TransactionClient, attemptId: string, hashes: string[]) {
  const saved = await db.storeTrialClaim.findMany({ where: { attemptId }, select: { storeHash: true } });
  return saved.length > 0 && saved.length === hashes.length && saved.every(row => hashes.includes(row.storeHash));
}

export async function mayLinkStore(db: Prisma.TransactionClient, userId: number, domains: string[]) {
  const pending = await db.billingCheckoutAttempt.findFirst({ where: { userId, provider: 'razorpay',
    OR: [{ status: { in: ['creating','created','failed','reconcile'] } },
      { status: 'ended', expiresAt: { gt: new Date() }, trialInvoiceId: null },
      { status: { in: ['completed', 'ended'] }, trialInvoiceId: { not: null },
        user: { planType: { in: TRIAL_PLANS }, trialExpiresAt: { gt: new Date() } } }] },
    orderBy: { createdAt: 'desc' }, select: { id: true } });
  if (!pending) return true;
  const hashes = trialIdentities({ verifiedStoreDomain: null, storeVerifiedAt: null },
    domains.map(shopDomain => ({ shopDomain, primaryDomain: null })));
  return hashes.length > 0 && await db.storeTrialClaim.count({
    where: { attemptId: pending.id, storeHash: { in: hashes } }
  }) === hashes.length;
}
