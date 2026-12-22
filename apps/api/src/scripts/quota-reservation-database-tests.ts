import { allocate, creditValue, balances } from '../lib/subscription-credits';
import { wallet } from '../lib/developer-spend';
import products from '../lib/product-catalog';
import assert from 'assert';
import { mock } from 'node:test';
import crypto from 'crypto';
import { PrismaClient } from '@prisma/client';
import { requireDisposableDatabase } from '../lib/disposable-database';
import { issueMonthlyApiBills, meteredPeriod } from '../lib/metered-api';
import { getUsagePeriodBounds, getUserMonthlyUsage, getUserQuotaUsage } from '../lib/usage';
import { redactShopifyInstallationData } from '../services/shopify-redaction';
import { appendSecurityAudit, verifySecurityAuditChain } from '../lib/audit-log';
import { createTryOnDispatcher } from '../lib/tryon-dispatch';
import { observeTryOnTerminalResponse, type TryOnLease } from '../lib/tryon-concurrency';
import { completePublicTryOn, PUBLIC_TRYON_ROUTE } from '../lib/public-tryon-completion';
import {
  reserveTryOnUsage, markUsageDispatched, releaseUndispatchedUsage, releaseProvenNoResultUsage,
  commitTryOnResultUsage as stageResult, confirmDelivery, releaseMissedDeliveries, commitLegacyRenderUsage, QuotaTicket,
} from '../lib/quota-reservations';

// Simulate both sides of a received image for the existing quota race and failure tests.
async function commitTryOnResultUsage(...args: Parameters<typeof stageResult>) {
  const [db, ticket, data, finalize] = args;
  const proof = crypto.createHash('sha256').update(ticket.id).digest('hex');
  const result = await stageResult(db, ticket, data, finalize, proof);
  if (data.status === 'generated') {
    assert.ok(await confirmDelivery(db, ticket.userId, ticket.apiKeyId, result.id, proof, () => true));
  }
  return result;
}

// Called only inside the guarded billing fixture. The caller owns cleanup of
// these exact user IDs; no production endpoint or real inference is involved.
export const verifyQuotaReservations = async (prisma: PrismaClient, ownedUsers: number[]) => {
  const starterLimit = products.starter.quota;
  const url = requireDisposableDatabase(process.env);
  const replica = new PrismaClient({ datasources: { db: { url } } });
  const at = new Date();
  const periodEnd = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1));
  const marker = crypto.randomUUID();
  const user = await prisma.user.create({ data: {
    email: `billing-db-quota-${marker}@example.invalid`, passwordHash: 'synthetic-not-a-login',
    planType: 'starter', subscriptionProvider: 'stripe', subscriptionStatus: 'active',
    subscriptionCurrentPeriodEndsAt: periodEnd,
  } });
  ownedUsers.push(user.id);
  try {
    const keys = await Promise.all([0, 1].map((index) => prisma.apiKey.create({ data: {
      userId: user.id, keyHash: crypto.createHash('sha256').update(`${marker}:${index}`).digest('hex'),
      kind: 'manual', domainWhitelist: 'quota.example.invalid',
    } })));
    const period = getUsagePeriodBounds(user, at);
    await prisma.billingUsagePeriod.create({ data: {
      apiKeyId: keys[0].id, periodStart: period.periodStart, periodEnd: period.periodEnd, renderCount: starterLimit - 1,
    } });
    const attempts = await Promise.all(Array.from({ length: 12 }, (_, index) =>
      reserveTryOnUsage(index % 2 ? prisma : replica, user.id, keys[index % 2].id, crypto.randomUUID(), 'tryon', at)));
    const winners = attempts.filter((item) => item.ok);
    assert.equal(winners.length, 1, 'Only one of twelve requests across replicas/keys may reserve the final quota unit');
    for (const result of attempts.filter((item) => !item.ok)) assert.equal(result.reason, 'QUOTA_EXCEEDED');
    const admitted = winners[0];
    assert.ok(admitted.ok);
    const ticket = admitted.ticket;
    assert.equal(await getUserMonthlyUsage(prisma, user.id, at), starterLimit - 1, 'Reservation is not a charge');
    const snapshot = await getUserQuotaUsage(prisma, user.id, at);
    assert.equal(snapshot.used, starterLimit - 1);
    assert.equal(snapshot.reserved, 1, 'Reporting must expose pending work separately from charged usage');
    // Oracle staging has one pooled connection. A parallel dashboard request
    // may hold it longer than the one-second admission deadline for writers.
    const singleConnectionUrl = new URL(url);
    singleConnectionUrl.searchParams.set('connection_limit', '1');
    const dashboard = new PrismaClient({ datasourceUrl: singleConnectionUrl.toString() });
    try {
      let notifyOccupied!: () => void;
      const occupied = new Promise<void>(resolve => { notifyOccupied = resolve; });
      const otherRequest = dashboard.$transaction(async tx => {
        await tx.$queryRaw`SELECT 1`;
        notifyOccupied();
        await new Promise(resolve => setTimeout(resolve, 1500));
      });
      await Promise.race([occupied, otherRequest]);
      const [queuedSnapshot] = await Promise.all([getUserQuotaUsage(dashboard, user.id, at), otherRequest]);
      assert.deepEqual(queuedSnapshot, snapshot, 'An overlapping read must preserve completed and reserved totals');
    } finally {
      await dashboard.$disconnect();
    }
    await prisma.usageReservation.update({ where: { id: ticket.id }, data: { createdAt: new Date(0) } });
    const stale = await reserveTryOnUsage(prisma, user.id, keys[0].id, crypto.randomUUID(), 'tryon', at);
    assert.deepEqual(stale, { ok: false, reason: 'QUOTA_EXCEEDED' }, 'An old unresolved hold must not expire and oversubscribe work');
    await markUsageDispatched(prisma, ticket);
    await assert.rejects(() => markUsageDispatched(prisma, ticket), /ALREADY_DISPATCHED/);
    assert.equal(await releaseUndispatchedUsage(prisma, ticket), false, 'Dispatched work cannot be released without terminal evidence');
    await assert.rejects(() => releaseUndispatchedUsage(prisma, { ...ticket, userId: user.id + 100000 }), /NOT_FOUND/);
    await assert.rejects(() => releaseUndispatchedUsage(prisma, { ...ticket, apiKeyId: keys[1].id === ticket.apiKeyId ? keys[0].id : keys[1].id }), /NOT_FOUND/);
    const data = (value: QuotaTicket, status: 'generated' | 'rejected' = 'generated') => ({
      userId: value.userId, apiKeyId: value.apiKeyId, requestId: value.requestId,
      engine: 'synthetic-quota-test', status, personImageUrl: null, resultImageUrl: null,
    });
    const committed = await Promise.all(Array.from({ length: 6 }, (_, index) =>
      commitTryOnResultUsage(index % 2 ? prisma : replica, ticket, data(ticket))));
    assert.equal(new Set(committed.map((item) => item.id)).size, 1, 'Settlement retry must not create or charge a second result');
    assert.equal(await getUserMonthlyUsage(prisma, user.id, at), starterLimit);
    assert.equal(await prisma.securityAuditLog.count({ where: { targetId: ticket.id, action: 'billing.quota_committed' } }), 1);
    assert.equal((await prisma.usage.aggregate({ where: { apiKey: { userId: user.id } }, _sum: { renderCount: true } }))._sum.renderCount, 1);
    assert.equal((await prisma.usageDaily.aggregate({ where: { apiKey: { userId: user.id } }, _sum: { count: true } }))._sum.count, 1);
    console.log('PASS quota final-unit race across two replicas/two keys, durable holds and exactly-once completion');

    const nextEnd = new Date(periodEnd);
    nextEnd.setUTCMonth(nextEnd.getUTCMonth() + 1);
    await prisma.user.update({ where: { id: user.id }, data: { subscriptionCurrentPeriodEndsAt: nextEnd } });
    const nextAt = new Date(periodEnd.getTime() + 3600000);
    assert.equal(await getUserMonthlyUsage(prisma, user.id, nextAt), 0);
    await commitTryOnResultUsage(replica, ticket, data(ticket));
    assert.equal(await getUserMonthlyUsage(prisma, user.id, nextAt), 0, 'A late old-period retry must not charge the new period');
    const reserve = async (kind: QuotaTicket['kind'] = 'tryon') => {
      const admission = await reserveTryOnUsage(prisma, user.id, keys[0].id, crypto.randomUUID(), kind, nextAt);
      assert.ok(admission.ok);
      return admission.ticket;
    };
    const rejected = await reserve();
    await markUsageDispatched(prisma, rejected);
    const rejectedResult = await commitTryOnResultUsage(prisma, rejected, data(rejected, 'rejected'));
    assert.equal(rejectedResult.status, 'rejected');
    assert.equal((await prisma.usageReservation.findUniqueOrThrow({ where: { id: rejected.id } })).status, 'released');
    assert.equal(await getUserMonthlyUsage(prisma, user.id, nextAt), 0);
    const neverDispatched = await reserve();
    assert.equal(await releaseUndispatchedUsage(prisma, neverDispatched), true);
    assert.equal(await releaseUndispatchedUsage(prisma, neverDispatched), false);
    assert.deepEqual(await reserveTryOnUsage(prisma, user.id, keys[0].id, neverDispatched.requestId, 'tryon', nextAt),
      { ok: false, reason: 'REQUEST_ALREADY_RESERVED' });
    await assert.rejects(() => commitTryOnResultUsage(prisma, neverDispatched, data(neverDispatched)), /STATE_INVALID/);
    await assert.rejects(() => commitTryOnResultUsage(prisma, ticket, { ...data(ticket), userId: user.id + 1 }), /MISMATCH/);
    await assert.rejects(() => commitTryOnResultUsage(prisma, ticket, { ...data(ticket), personImageUrl: 'synthetic-rejected-reference' }), /MISMATCH/);
    console.log('PASS quota rollover, quality rejection, pre-dispatch release, replay and cross-tenant boundaries');
    for (const reason of ['transport_not_invoked','ai_not_dispatched','ai_terminal_failure'] as const) {
      const noResult = await reserve(); await markUsageDispatched(prisma, noResult);
      await assert.rejects(() => releaseProvenNoResultUsage(prisma, {...noResult, userId: user.id+100000}, reason), /NOT_FOUND/);
      assert.equal(await releaseProvenNoResultUsage(prisma, noResult, reason), true);
      assert.equal(await releaseProvenNoResultUsage(prisma, noResult, reason), false);
      assert.equal(await prisma.tryOnResult.count({where: {requestId: noResult.requestId}}), 0);
    }
    assert.equal(await releaseProvenNoResultUsage(prisma, ticket, 'transport_not_invoked'), false, 'A settled result cannot be uncharged through a no-result cleanup');
    console.log('PASS exact-ticket no-transport/pre-enqueue/terminal-failure quota cleanup is idempotent and cannot change another tenant or settled result');

    const spoolFailure = await reserve();
    const lease: TryOnLease = {
      token: crypto.randomUUID(), tenantKey: 'synthetic', globalKey: 'synthetic', guard: 'synthetic',
      phase: 'reserved', signal: new AbortController().signal,
    };
    const dispatch = createTryOnDispatcher({
      markUsage: markUsageDispatched,
      releaseQuota: releaseProvenNoResultUsage,
      dispatchSlot: async (slot) => { slot.phase = 'dispatched'; },
      observe: observeTryOnTerminalResponse,
      releaseSlot: async (slot) => { assert.equal(slot.phase, 'terminal'); },
    });
    const failedResponse = await dispatch(prisma, spoolFailure, lease, async () => new Response(null, {
      status: 503,
      headers: {
        'x-drapixai-admission-protocol': '1',
        'x-drapixai-work-state': 'not-dispatched',
        'x-request-id': lease.token,
      },
    }));
    assert.equal(failedResponse.status, 503);
    const afterSpoolFailure = await getUserQuotaUsage(prisma, user.id, nextAt);
    assert.equal(afterSpoolFailure.used, 0);
    assert.equal(afterSpoolFailure.reserved, 0);
    assert.equal((await prisma.usageReservation.findUniqueOrThrow({ where: { id: spoolFailure.id } })).status, 'released');
    console.log('PASS a confirmed spool failure releases the paid reservation without adding usage');

    const rollback = await reserve();
    await markUsageDispatched(prisma, rollback);
    const identifier = `quota_test_${marker.replace(/-/g, '')}`;
    // Metadata is durable before acknowledgement. A failure in the second write
    // must roll back every charge and leave a retryable confirmation.
    await prisma.$executeRawUnsafe(`CREATE FUNCTION "${identifier}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."apiKeyId" = ${keys[0].id} THEN RAISE EXCEPTION 'SYNTHETIC_QUOTA_COUNTER_FAILURE'; END IF; RETURN NEW; END $$`);
    try {
      await prisma.$executeRawUnsafe(`CREATE TRIGGER "${identifier}" BEFORE INSERT OR UPDATE ON "UsageDaily" FOR EACH ROW EXECUTE FUNCTION "${identifier}"()`);
      await assert.rejects(() => commitTryOnResultUsage(prisma, rollback, data(rollback)));
      assert.equal(await prisma.tryOnResult.count({ where: { requestId: rollback.requestId } }), 1);
      assert.equal(await getUserMonthlyUsage(prisma, user.id, nextAt), 0);
      assert.equal((await prisma.usage.aggregate({ where: { apiKey: { userId: user.id } }, _sum: { renderCount: true } }))._sum.renderCount, 1);
      assert.equal((await prisma.usageReservation.findUniqueOrThrow({ where: { id: rollback.id } })).status, 'reserved');
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${identifier}" ON "UsageDaily"`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION "${identifier}"()`);
    }
    await commitTryOnResultUsage(prisma, rollback, data(rollback));
    assert.equal(await getUserMonthlyUsage(prisma, user.id, nextAt), 1);
    console.log('PASS atomic confirmation rollback under a real database failure and successful retry');

    const legacy = await reserve('legacy_render');
    const render = await prisma.render.create({ data: { apiKeyId: legacy.apiKeyId, status: 'pending' } });
    await markUsageDispatched(prisma, legacy, render.id);
    await Promise.all([commitLegacyRenderUsage(prisma, legacy), commitLegacyRenderUsage(replica, legacy)]);
    assert.equal(await getUserMonthlyUsage(prisma, user.id, nextAt), 2);
    assert.equal(await releaseUndispatchedUsage(prisma, legacy), false);
    const auditFailure = await reserve();
    await markUsageDispatched(prisma, auditFailure);
    const auditIdentifier = identifier + '_audit';
    await prisma.$executeRawUnsafe(`CREATE FUNCTION "${auditIdentifier}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."requestId" = '${auditFailure.requestId}' AND NEW."action" = 'billing.quota_committed' THEN RAISE EXCEPTION 'SYNTHETIC_QUOTA_AUDIT_FAILURE'; END IF; RETURN NEW; END $$`);
    try {
      await prisma.$executeRawUnsafe(`CREATE TRIGGER "${auditIdentifier}" BEFORE INSERT ON "SecurityAuditLog" FOR EACH ROW EXECUTE FUNCTION "${auditIdentifier}"()`);
      await assert.rejects(() => commitTryOnResultUsage(prisma, auditFailure, data(auditFailure)));
      assert.equal(await prisma.tryOnResult.count({ where: { requestId: auditFailure.requestId } }), 1);
      assert.equal(await getUserMonthlyUsage(prisma, user.id, nextAt), 2);
      assert.equal((await prisma.usageReservation.findUniqueOrThrow({ where: { id: auditFailure.id } })).status, 'reserved');
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${auditIdentifier}" ON "SecurityAuditLog"`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION "${auditIdentifier}"()`);
    }
    await commitTryOnResultUsage(prisma, auditFailure, data(auditFailure));
    assert.equal(await getUserMonthlyUsage(prisma, user.id, nextAt), 3);
    assert.equal(await prisma.securityAuditLog.count({ where: { targetId: auditFailure.id, action: 'billing.quota_committed' } }), 1);
    console.log('PASS an immutable-audit insertion failure rolls back result, counters and settlement together');

    const publicTicket = await reserve();
    await markUsageDispatched(prisma, publicTicket);
    const makeReceipt = () => prisma.apiIdempotencyRecord.create({ data: {
      userId: user.id, apiKeyId: keys[0].id, route: PUBLIC_TRYON_ROUTE,
      keyHash: crypto.randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() + 60000),
    } });
    const receipt = await makeReceipt();
    const endpoint = await prisma.webhookEndpoint.create({ data: {
      userId: user.id, url: 'https://merchant.example.invalid', events: 'tryon.completed,tryon.rejected',
      encryptedSecret: 'synthetic-unused',
    } });
    const foreignUser = await prisma.user.create({ data: {
      email: `billing-db-foreign-${marker}@example.invalid`, passwordHash: 'synthetic-not-a-login',
    } });
    ownedUsers.push(foreignUser.id);
    const foreignEndpoint = await prisma.webhookEndpoint.create({ data: {
      userId: foreignUser.id, url: 'https://foreign.example.invalid', events: '*', encryptedSecret: 'synthetic-unused',
    } });
    const publicEvent = `evt_${receipt.id}`;
    const finishPublic = (db: PrismaClient, claim = receipt) => commitTryOnResultUsage(db, publicTicket, data(publicTicket),
      (transaction, result) => completePublicTryOn(transaction, claim, result));
    await assert.rejects(() => finishPublic(prisma, { ...receipt, userId: foreignUser.id }), /RESULT_MISMATCH/);
    await assert.rejects(() => finishPublic(prisma, { ...receipt, expiresAt: new Date(0) }), /RECEIPT_LOST/);
    const outboxIdentifier = identifier + '_outbox';
    await prisma.$executeRawUnsafe(`CREATE FUNCTION "${outboxIdentifier}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."eventId" = '${publicEvent}' THEN RAISE EXCEPTION 'SYNTHETIC_OUTBOX_FAILURE'; END IF; RETURN NEW; END $$`);
    try {
      await prisma.$executeRawUnsafe(`CREATE TRIGGER "${outboxIdentifier}" BEFORE INSERT ON "WebhookDelivery" FOR EACH ROW EXECUTE FUNCTION "${outboxIdentifier}"()`);
      await assert.rejects(() => finishPublic(prisma), /SYNTHETIC_OUTBOX_FAILURE/);
      assert.equal(await prisma.tryOnResult.count({ where: { requestId: publicTicket.requestId } }), 0);
      assert.equal(await getUserMonthlyUsage(prisma, user.id, nextAt), 3);
      assert.equal((await prisma.usageReservation.findUniqueOrThrow({ where: { id: publicTicket.id } })).status, 'reserved');
      assert.equal((await prisma.apiIdempotencyRecord.findUniqueOrThrow({ where: { id: receipt.id } })).state, 'processing');
      assert.equal(await prisma.webhookDelivery.count({ where: { eventId: publicEvent } }), 0);
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${outboxIdentifier}" ON "WebhookDelivery"`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION "${outboxIdentifier}"()`);
    }
    const completed = await Promise.all([finishPublic(prisma), finishPublic(replica)]);
    assert.equal(completed[0].id, completed[1].id);
    const durableReceipt = await replica.apiIdempotencyRecord.findUniqueOrThrow({ where: { id: receipt.id } });
    assert.equal(durableReceipt.state, 'completed');
    assert.equal(durableReceipt.responseStatus, 200);
    assert.equal(durableReceipt.tryOnResultId, completed[0].id);
    assert.equal(await getUserMonthlyUsage(prisma, user.id, nextAt), 4);
    const events = await replica.webhookDelivery.findMany({ where: { eventId: publicEvent } });
    assert.deepEqual(events.map((event) => event.endpointId), [endpoint.id]);
    assert.equal(events[0].eventType, 'tryon.completed');
    assert.deepEqual(Object.keys((events[0].payload as { data: object }).data).sort(),
      ['latency_ms', 'product_id', 'quality_score', 'status', 'tryon_id', 'warnings']);

    const publicRejected = await reserve();
    await markUsageDispatched(prisma, publicRejected);
    const rejectedReceipt = await makeReceipt();
    const rejectedPublicResult = await commitTryOnResultUsage(prisma, publicRejected, data(publicRejected, 'rejected'),
      (transaction, result) => completePublicTryOn(transaction, rejectedReceipt, result));
    assert.equal(rejectedPublicResult.resultImageUrl, null);
    assert.equal((await prisma.apiIdempotencyRecord.findUniqueOrThrow({ where: { id: rejectedReceipt.id } })).responseStatus, 422);
    assert.equal(await prisma.webhookDelivery.count({ where: { eventId: `evt_${rejectedReceipt.id}`, eventType: 'tryon.rejected' } }), 1);
    assert.equal(await prisma.webhookDelivery.count({ where: { endpointId: foreignEndpoint.id } }), 0);
    assert.equal(await getUserMonthlyUsage(prisma, user.id, nextAt), 4);
    console.log('PASS public result, receipt, quota and tenant-scoped webhook commit together, with rollback, duplicate settlement and quality rejection');

    await prisma.apiKey.update({ where: { id: keys[0].id }, data: { isActive: false } });
    assert.deepEqual(await reserveTryOnUsage(prisma, user.id, keys[0].id, crypto.randomUUID(), 'tryon', nextAt),
      { ok: false, reason: 'API_KEY_INACTIVE' });
    await prisma.user.update({ where: { id: user.id }, data: { subscriptionStatus: 'past_due' } });
    assert.deepEqual(await reserveTryOnUsage(prisma, user.id, keys[1].id, crypto.randomUUID(), 'tryon', nextAt),
      { ok: false, reason: 'PLAN_INACTIVE' });
    console.log('PASS legacy queue admission exactly once, key revocation and fresh subscription denial');
    await prisma.user.update({ where: { id: user.id }, data: { subscriptionStatus: 'active' } });
    const heldForRedaction = await reserveTryOnUsage(prisma, user.id, keys[1].id, crypto.randomUUID(), 'tryon', nextAt);
    assert.ok(heldForRedaction.ok);
    await markUsageDispatched(prisma, heldForRedaction.ticket);
    const installation = await prisma.shopifyInstallation.create({ data: {
      userId: user.id, shopDomain: `quota-${marker}.myshopify.com`, storefrontApiKeyId: keys[1].id,
      encryptedAccessToken: 'synthetic-not-a-token', scopes: 'read_products',
    } });
    await redactShopifyInstallationData(prisma, installation);
    const redactedKey = await prisma.apiKey.findUniqueOrThrow({ where: { id: keys[1].id } });
    assert.equal(redactedKey.isActive, false);
    assert.equal(redactedKey.domainWhitelist, 'redacted.invalid');
    assert.equal(redactedKey.scopes, '');
    assert.equal(await prisma.shopifyInstallation.findUnique({ where: { id: installation.id } }), null);
    assert.equal((await prisma.usageReservation.findUniqueOrThrow({ where: { id: heldForRedaction.ticket.id } })).status, 'reserved');
    await assert.rejects(() => prisma.apiKey.delete({ where: { id: keys[1].id } }));
    console.log('PASS storefront redaction revokes access without erasing unsettled quota or accounting references');
    await Promise.all(Array.from({ length: 12 }, (_, index) => appendSecurityAudit(index % 2 ? prisma : replica, {
      actorUserId: user.id, actorRole: 'system', action: 'billing.synthetic_concurrency_probe',
      targetType: 'quota_test', targetId: marker, metadata: { index },
    })));
    assert.ok((await verifySecurityAuditChain(prisma)).valid, 'Concurrent quota-related audit writes must preserve one valid chain');
    console.log('PASS concurrent audit writes across replicas preserve the immutable chain');

    const app = await prisma.user.create({ data: { email: `billing-metered-${marker}@example.invalid`,
      passwordHash: 'synthetic', planType: 'api_metered' } });
    ownedUsers.push(app.id);
    const unit = products.apiMetered.unitAmountMinor;
    process.env.DRAPIXAI_POSTPAID_CEILINGS_INR_MINOR = [2,3,4,5].map(n=>n*unit).join(',');
    const mandateValidUntil = new Date(at.getTime() + 3600000);
    await prisma.developerAccount.create({ data: { userId: app.id, approvedLimitMinor: 2 * unit, mandateValidUntil } });
    const manualKey = { userId: app.id, kind: 'manual', domainWhitelist: 'fixture.example.invalid' };
    const unfunded = await prisma.apiKey.create({ data: { ...manualKey, keyHash: crypto.randomBytes(32).toString('hex') } });
    process.env.DRAPIXAI_METERED_API_ENABLED = '1';
    assert.deepEqual(await reserveTryOnUsage(prisma, app.id, unfunded.id, crypto.randomUUID(), 'tryon', at, true),
      { ok: false, reason: 'KEY_FUNDING_REQUIRED' });
    await prisma.user.update({ where: { id: app.id }, data: { merchantMfaEnabled: true } });
    const appKey = await prisma.apiKey.create({ data: {
      ...manualKey, keyHash: crypto.randomBytes(32).toString('hex'), fundingMode: 'postpaid',
      serviceQuality: 'standard', monthlyLimitMinor: 2 * unit,
    } });
    const reserveApi = async (id = crypto.randomUUID()) => {
      const result = await reserveTryOnUsage(prisma, app.id, appKey.id, id, 'tryon', at, true);
      assert.ok(result.ok);
      return result.ticket;
    };
    assert.equal((await reserveTryOnUsage(prisma, app.id, appKey.id, crypto.randomUUID())).ok, false);
    const failed = await reserveApi();
    await markUsageDispatched(prisma, failed);
    await releaseProvenNoResultUsage(prisma, failed, 'ai_terminal_failure');
    const rejectedApi = await reserveApi();
    await markUsageDispatched(prisma, rejectedApi);
    await commitTryOnResultUsage(prisma, rejectedApi, data(rejectedApi, 'rejected'));
    assert.equal(await prisma.apiUsageBill.count({ where: { userId: app.id } }), 0);
    console.log('PASS failed and quality-rejected metered API attempts accrue zero rupees and create no bill');
    const apiSuccess = await reserveApi();
    await markUsageDispatched(prisma, apiSuccess);
    const claim = await prisma.apiIdempotencyRecord.create({ data: { userId: app.id, apiKeyId: appKey.id,
      route: PUBLIC_TRYON_ROUTE, keyHash: crypto.randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() + 60000) } });
    const finish = (db: PrismaClient) => commitTryOnResultUsage(db, apiSuccess, data(apiSuccess),
      (tx, result) => completePublicTryOn(tx, claim, result));
    await Promise.all([finish(prisma), finish(replica), finish(prisma)]);
    const bill = await prisma.apiUsageBill.findFirstOrThrow({ where: { userId: app.id } });
    assert.equal(bill.amountMinor, products.apiMetered.unitAmountMinor);
    assert.equal(bill.units, 1);
    assert.equal(bill.issuedAt, null);
    assert.equal((await prisma.apiIdempotencyRecord.findUniqueOrThrow({ where: { id: claim.id } })).state, 'completed');
    assert.equal((await reserveTryOnUsage(prisma, app.id, appKey.id, apiSuccess.requestId, 'tryon', at, true)).ok, false);
    console.log('PASS duplicate metered settlement and reservation produce one result, one receipt and one INR 8 charge');
    const december = meteredPeriod(new Date('2025-12-31T18:29:59.999Z'));
    assert.equal(december.periodEnd.toISOString(), '2025-12-31T18:30:00.000Z');
    assert.deepEqual(meteredPeriod(december.periodEnd).periodStart, december.periodEnd);
    const old = await prisma.apiUsageBill.create({ data: { ...december, userId: app.id, units: 3, amountMinor: 2400 } });
    await issueMonthlyApiBills(prisma);
    await issueMonthlyApiBills(replica);
    assert.deepEqual((await prisma.apiUsageBill.findUniqueOrThrow({ where: { id: old.id } })).issuedAt, december.periodEnd);
    assert.equal((await prisma.apiUsageBill.findUniqueOrThrow({ where: { id: bill.id } })).issuedAt, null);
    assert.equal(await prisma.apiUsageBill.count({ where: { userId: app.id, issuedAt: { not: null } } }), 1);
    console.log('PASS monthly bill issuance catches up and runs twice with exactly one bill at the India month boundary');

    const userId = app.id;
    const fundedKey = (fundingMode: string) => prisma.apiKey.create({ data: {
      userId, kind:'manual', fundingMode, monthlyLimitMinor:unit, serviceQuality:'standard',
      domainWhitelist:'example.invalid', keyHash:crypto.randomBytes(32).toString('hex'),
    } });
    const prepaid = await fundedKey('prepaid');
    const second = await fundedKey('prepaid');
    const postpaid = await fundedKey('postpaid');
    const request = (id:number, db=prisma) => reserveTryOnUsage(db,userId,id,crypto.randomUUID(),'tryon',at,true);
    await prisma.user.update({ where:{id:userId}, data:{merchantMfaEnabled:false} });
    await prisma.developerAccount.update({ where:{userId}, data:{mandateValidUntil:null} });
    try {
      assert.deepEqual(await request(prepaid.id), { ok:false, reason:'MFA_REQUIRED' });
      await prisma.user.update({ where:{ id:userId },data:{ merchantMfaEnabled:true } });
      assert.deepEqual(await request(prepaid.id), { ok:false, reason:'WALLET_INSUFFICIENT' });
      assert.deepEqual(await request(postpaid.id), { ok:false, reason:'AUTOPAY_REQUIRED' });
      await prisma.developerAccount.update({ where:{userId},data:{ mandateValidUntil: new Date(at.getTime()+3600000) } });
      assert.deepEqual(await request(postpaid.id), { ok:false, reason:'PRIOR_BILL_UNPAID' });
      await prisma.apiUsageBill.update({where:{id:old.id}, data:{paidAt:at,paymentId:crypto.randomUUID()}});
      const authorized = await request(postpaid.id);
      assert.ok(authorized.ok);
      const assertStopped = async (held: QuotaTicket) => {
        let sent = false;
        await assert.rejects(dispatch(replica, held, { ...lease, phase: 'reserved' }, async () => {
          sent = true;
          throw new Error('UNEXPECTED_TRANSPORT');
        }), /TRYON_AUTHORIZATION_CHANGED/);
        assert.equal(sent, false);
        const row = await prisma.usageReservation.findUniqueOrThrow({where:{id:held.id}});
        assert.equal(row.dispatchedAt, null);
        assert.equal(row.status, 'released');
      };
      await prisma.developerAccount.update({ where:{userId}, data:{ mandateValidUntil:null } });
      await assertStopped(authorized.ticket);
      assert.deepEqual(await request(postpaid.id),{ok:false,reason:'AUTOPAY_REQUIRED'});
      const payment = { userId, paymentRef:crypto.randomUUID(), amountMinor:100000 };
      await prisma.walletDeposit.create({ data: payment });
      await assert.rejects(prisma.walletDeposit.create({ data: payment }));
      for (const change of [
        { revokedAt: at, isActive: false }, { expiresAt: at }, { deliveryPausedAt: at },
        { monthlyLimitMinor: unit - 1 },
      ]) {
        const key = await fundedKey('prepaid');
        const held = await request(key.id);
        assert.ok(held.ok);
        await prisma.apiKey.update({where:{id:key.id},data:change});
        await assertStopped(held.ticket);
      }
      await assert.rejects(prisma.apiKey.update({where:{id:prepaid.id},data:{fundingMode:'postpaid'}}),/Immutable billing terms/);
      const beforeMfaRemoval = await request(prepaid.id);
      assert.ok(beforeMfaRemoval.ok);
      await prisma.user.update({where:{id:userId},data:{merchantMfaEnabled:false}});
      await assertStopped(beforeMfaRemoval.ticket);
      await prisma.user.update({where:{id:userId},data:{merchantMfaEnabled:true}});
      assert.deepEqual(await wallet(prisma,userId),{balance:100000,available:100000,held:0});
      console.log('PASS revoked, expired, paused, over-budget, changed funding, withdrawn mandate and disabled MFA stop queued work before transport and release every hold');
      const attempts = await Promise.all([request(prepaid.id), request(prepaid.id,replica)]);
      assert.equal(attempts.filter(a => a.ok).length,1);
      const admitted = attempts.find(a=>a.ok)!;
      assert.ok(admitted.ok);
      assert.deepEqual(await request(prepaid.id),{ok:false,reason:'KEY_BUDGET_EXCEEDED'});
      const otherKey = await request(second.id);
      assert.ok(otherKey.ok);
      assert.equal((await wallet(prisma,userId)).held,unit*2);
      await releaseUndispatchedUsage(prisma,otherKey.ticket);
      await markUsageDispatched(prisma,admitted.ticket);
      await commitTryOnResultUsage(prisma,admitted.ticket,data(admitted.ticket));
      assert.deepEqual(await wallet(prisma,userId),{balance:100000-unit,available:100000-unit,held:0});
      assert.equal((await prisma.apiUsageBill.findUniqueOrThrow({where:{id:bill.id}})).units,1);
      console.log('PASS prepaid cross-key wallet, concurrent hard cap, unpaid period, mandate withdrawal and single-source debit');
    } finally {
      await prisma.walletDeposit.deleteMany({where:{userId}});
    }

    // Reauthorize the sandbox account so each missed delivery reaches the real settlement path.
    await prisma.developerAccount.update({where:{userId},data:{mandateValidUntil}});
    for (let miss = 1; miss <= 3; miss++) {
      const admission = await reserveTryOnUsage(prisma, app.id, apiSuccess.apiKeyId, crypto.randomUUID(), 'tryon', new Date(), true);
      assert.ok(admission.ok);
      const pending = admission.ticket;
      await markUsageDispatched(prisma, pending);
      const proof = crypto.randomBytes(32).toString('hex');
      const result = await stageResult(prisma, pending, data(pending), undefined, proof);
      assert.equal(await confirmDelivery(prisma, user.id, pending.apiKeyId, result.id, proof, () => true), false);
      assert.equal(await confirmDelivery(prisma, app.id, pending.apiKeyId, result.id, proof, () => false), false);
      const future = new Date(Date.now() + 301000);
      await Promise.all([releaseMissedDeliveries(prisma, future), releaseMissedDeliveries(replica, future)]);
      assert.equal(await confirmDelivery(prisma, app.id, pending.apiKeyId, result.id, proof, () => true), false);
      assert.equal((await prisma.apiKey.findUniqueOrThrow({ where: { id: pending.apiKeyId } })).missedDeliveries, miss);
    }
    assert.deepEqual(await reserveTryOnUsage(prisma, app.id, apiSuccess.apiKeyId, crypto.randomUUID(), 'tryon', new Date(), true),
      { ok: false, reason: 'DELIVERY_CONFIRMATION_PAUSED' });
    assert.equal((await prisma.apiUsageBill.findUniqueOrThrow({ where: { id: bill.id } })).units, 1);
    console.log('PASS concurrent missing delivery cleanup, late and wrong-owner denial, key-only pause and zero extra billing');
    delete process.env.DRAPIXAI_METERED_API_ENABLED;
    for (const [planType, quota] of [['trial', products.trial.quota], ['trial_public_v1', 50], ['growth', products.growth.quota], ['pro', 25000]] as const) {
      const isTrial = planType === 'trial' || planType === 'trial_public_v1';
      const trialEnd = new Date(at.getTime() + products.trial.days * 86400000);
      const paidUser = await prisma.user.create({ data: {
        email: `billing-db-quota-${planType}-${marker}@example.invalid`,
        passwordHash: 'synthetic-not-a-login',
        planType,
        subscriptionProvider: planType === 'trial_public_v1' ? 'razorpay' : 'stripe',
        subscriptionStatus: isTrial ? 'trialing' : 'active',
        subscriptionCurrentPeriodEndsAt: isTrial ? trialEnd : periodEnd,
        trialExpiresAt: isTrial ? trialEnd : null,
      } });
      ownedUsers.push(paidUser.id);
      const key = await prisma.apiKey.create({ data: {
        userId: paidUser.id,
        keyHash: crypto.createHash('sha256').update(`${marker}:${planType}`).digest('hex'),
        kind: 'manual',
        domainWhitelist: 'quota.example.invalid',
      } });
      const paidPeriod = getUsagePeriodBounds(paidUser, at);
      const usage = await prisma.billingUsagePeriod.create({ data: {
        apiKeyId: key.id,
        periodStart: paidPeriod.periodStart,
        periodEnd: paidPeriod.periodEnd,
        renderCount: isTrial ? 0 : 1200,
      } });
      const reservePaid = () => reserveTryOnUsage(prisma, paidUser.id, key.id, crypto.randomUUID(), 'tryon', at);
      assert.deepEqual(await reserveTryOnUsage(prisma,paidUser.id,key.id,crypto.randomUUID(),'tryon',at,false,undefined,'hd'),
        {ok:false,reason:'QUALITY_NOT_ENTITLED'});
      const admitted = await reservePaid();
      assert.ok(admitted.ok);
      assert.equal(admitted.plan.quota, quota);
      assert.equal(await releaseUndispatchedUsage(prisma, admitted.ticket), true);
      await prisma.billingUsagePeriod.update({ where: { id: usage.id }, data: { renderCount: quota - 1 } });
      const lastUnit = await reservePaid();
      assert.ok(lastUnit.ok);
      await markUsageDispatched(prisma, lastUnit.ticket);
      await commitTryOnResultUsage(prisma, lastUnit.ticket, data(lastUnit.ticket));
      assert.equal(await getUserMonthlyUsage(prisma, paidUser.id, at), quota);
      assert.deepEqual(await reservePaid(), { ok: false, reason: 'QUOTA_EXCEEDED' });
      if (planType === 'trial_public_v1') console.log('PASS public-v1 pauses after 50 Standard deliveries');
      if (planType === 'growth') {
        assert.throws(()=>creditValue(79,'standard'));
        assert.throws(()=>creditValue(80.2,'hd'));
        assert.deepEqual(creditValue(81,'hd'),{deliveries:40,remainder:1});
        assert.deepEqual(creditValue(80,'standard'),{deliveries:80,remainder:0});
        const subscriptionId = crypto.randomUUID();
        const userId = paidUser.id;
        await prisma.user.update({where:{id:userId},data:{subscriptionId}});
        const pack = (age:number) => ({ userId, subscriptionId, paymentRef:crypto.randomUUID(), credits:80,
          purchasedAt:new Date(at.getTime()-age*86400000), expiresAt:new Date(at.getTime()+(90-age)*86400000) });
        const firstPack=pack(89);
        await prisma.subscriptionCreditPack.createMany({ data:[pack(90),firstPack,pack(0)] });
        await assert.rejects(prisma.subscriptionCreditPack.create({data:firstPack}));
        const lots=await balances(prisma,userId,subscriptionId,at);
        assert.equal(lots.length,2);
        assert.deepEqual(allocate(lots,'standard',at,true),[]);
        assert.deepEqual(allocate(lots,'hd',lots[1].expiresAt,true),[{packRef:firstPack.paymentRef,credits:2}]);
        assert.equal(allocate([{...lots[0],remaining:1}],'hd',at,false),null);
        const tie = pack(30);
        const refs = ['z','a'].map(prefix=>prefix+tie.paymentRef);
        for (const paymentRef of refs) await prisma.subscriptionCreditPack.create({data:{...tie,paymentRef}});
        const before = await balances(prisma,userId,subscriptionId,new Date(+tie.expiresAt-1));
        assert.deepEqual(before.slice(0,2).map(l=>l.packRef),refs);
        assert.equal((await balances(prisma,userId,subscriptionId,tie.expiresAt)).length,1);
        console.log('PASS FIFO uses insertion sequence on exact ties and expires at precisely day 90');
        const pendingPack=await reservePaid();
        assert.ok(pendingPack.ok);
        assert.equal((await balances(replica,userId,subscriptionId,at))[0].remaining,79);
        assert.ok(await releaseUndispatchedUsage(prisma,pendingPack.ticket));
        const chargedPack=await reservePaid();
        assert.ok(chargedPack.ok);
        await markUsageDispatched(prisma,chargedPack.ticket);
        await commitTryOnResultUsage(prisma,chargedPack.ticket,data(chargedPack.ticket));
        assert.equal((await balances(prisma,userId,subscriptionId,at))[0].remaining,79);
        assert.equal(await getUserMonthlyUsage(prisma,userId,at),quota);
        const cancelledHold = await reservePaid();
        assert.ok(cancelledHold.ok);
        await prisma.user.update({where:{id:userId},data:{subscriptionStatus:'canceled'}});
        await prisma.user.update({where:{id:userId},data:{subscriptionStatus:'active'}});
        // Reproduce an API clock behind the database, even on a fast local replica.
        // The reservation must remain invalid after reactivation, without waiting
        // for the application clock to cross PostgreSQL's cancellation timestamp.
        const draw = await replica.subscriptionDraw.findFirstOrThrow({
          where: { reservationId: cancelledHold.ticket.id },
          select: { pack: { select: { voidedAt: true } } },
        });
        assert.ok(draw.pack.voidedAt);
        mock.timers.enable({ apis: ['Date'], now: draw.pack.voidedAt.getTime() - 1000 });
        try {
          await assert.rejects(markUsageDispatched(replica, cancelledHold.ticket), /TRYON_AUTHORIZATION_CHANGED/);
          assert.deepEqual(await balances(replica, userId, subscriptionId, at), []);
        } finally {
          mock.timers.reset();
        }
        await assert.rejects(markUsageDispatched(prisma,cancelledHold.ticket), /TRYON_AUTHORIZATION_CHANGED/);
        assert.ok(await releaseUndispatchedUsage(prisma,cancelledHold.ticket));
        assert.deepEqual(await balances(prisma,userId,subscriptionId,at),[]);
        assert.deepEqual(await reservePaid(),{ok:false,reason:'QUOTA_EXCEEDED'});
        console.log('PASS credits enforced after quota, earliest expiry, 90 days, release, single debit and permanent cancellation');
      }
      if (isTrial) {
        await prisma.billingUsagePeriod.update({ where: { id: usage.id }, data: { renderCount: 175 } });
        assert.deepEqual(await reservePaid(), { ok: false, reason: 'QUOTA_EXCEEDED' });
        assert.equal(await getUserMonthlyUsage(prisma, paidUser.id, at), 175);
      }
      console.log(`PASS ${planType} enforces its allowance of ${quota} successful try-ons`);
    }
  } finally {
    await replica.$disconnect();
  }
};
