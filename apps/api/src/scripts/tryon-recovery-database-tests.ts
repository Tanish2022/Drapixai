import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { requireDisposableDatabase } from '../lib/disposable-database';
import { bindTryOn, lookupTryOn, recoveryStatus } from '../lib/tryon-recovery';
import { reserveTryOnUsage, markUsageDispatched, commitTryOnResultUsage,
  confirmDelivery, releaseMissedDeliveries } from '../lib/quota-reservations';
import { reconcileTryOns } from '../services/tryon-reconciliation';
import { createTryOnDispatcher } from '../lib/tryon-dispatch';
import { observeTryOnTerminalResponse } from '../lib/tryon-concurrency';
import { releaseProvenNoResultUsage, releaseUndispatchedUsage } from '../lib/quota-reservations';
import { verifySecurityAuditChain } from '../lib/audit-log';

async function main() {
  const url = requireDisposableDatabase(process.env);
  if (new URL(url).pathname !== '/sprint5_disposable') throw Error('OWNED_FIXTURE_REQUIRED');
  const client = () => new PrismaClient({ datasources: { db: { url } } });
  const first = client(), second = client();
  try {
    const user = await first.user.create({ data: {
      email: randomUUID() + '@example.invalid', passwordHash: 'synthetic-invalid',
      planType: 'starter', subscriptionProvider: 'stripe', subscriptionStatus: 'active',
      subscriptionCurrentPeriodEndsAt: new Date(Date.now() + 86400000),
    } });
    const key = await first.apiKey.create({ data: { userId: user.id, kind: 'manual',
      domainWhitelist: 'example.invalid', keyHash: createHash('sha256').update(randomUUID()).digest('hex') } });
    const owner = { userId: user.id, apiKeyId: key.id, publicApi: false, productId: 'shirt' };
    const nonce = randomBytes(32).toString('hex');
    const reserve = (db: PrismaClient, ref: string, data = 'fixture') => reserveTryOnUsage(db, user.id, key.id,
      randomUUID(), 'tryon', new Date(), false, bindTryOn(owner, ref, Buffer.from(data), ['standard']));
    const claims = await Promise.all([reserve(first, nonce), reserve(second, nonce)]);
    const won = claims.find(c => c.ok);
    assert.ok(won?.ok);
    assert.equal(claims.filter(c => !c.ok && c.reason === 'REQUEST_ALREADY_RESERVED').length, 1);
    const changed = await reserve(second, nonce, 'changed');
    assert.ok(!changed.ok && changed.reason === 'IDEMPOTENCY_CONFLICT');
    const token = randomUUID();
    await markUsageDispatched(first, won.ticket, undefined, token);
    await first.usageReservation.update({ where: { id: won.ticket.id }, data: { transportAt: new Date() } });
    await first.$disconnect();
    const pending = await lookupTryOn(second, owner, nonce, won.ticket.id);
    assert.ok(pending && recoveryStatus(pending) === 'running');
    assert.equal(await lookupTryOn(second, { ...owner, apiKeyId: key.id + 1 }, nonce), null);
    console.log('PASS two SQL clients reserve once, reject changed input and recover the same in-flight job');

    const proofs: string[] = [], cleared = new Set<string>();
    const slots = { proofs: async () => proofs.slice(), consume: async (member: string) => {
      assert.equal(proofs.shift(), member); return 1;
    }, clear: async (token: string) => { cleared.add(token); return true; } };
    const status = async (id: string) => (await second.usageReservation.findUniqueOrThrow({ where: { id } })).status;
    await reconcileTryOns(second, new Date(Date.now() + 86400000), slots);
    assert.equal(await status(won.ticket.id), 'reserved');
    assert.equal(cleared.size, 0);
    proofs.push(token + ':' + won.ticket.id);
    const now = Date.now();
    await reconcileTryOns(second, new Date(now), slots);
    await reconcileTryOns(second, new Date(now + 60000), { ...slots, clear: async () => false });
    assert.equal(await status(won.ticket.id), 'released');
    await reconcileTryOns(second, new Date(now + 61000), slots);
    assert.deepEqual([...cleared], [token]);
    console.log('PASS uncertain work needs a matching proof and a failed slot release retries after settlement');

    const interrupted = await reserve(second, randomUUID());
    const waiting = await reserve(second, randomUUID());
    assert.ok(interrupted.ok && waiting.ok);
    await markUsageDispatched(second, interrupted.ticket, undefined, randomUUID());
    await reconcileTryOns(second, new Date(Date.now() + 3700000), slots);
    assert.equal(await status(interrupted.ticket.id), 'released');
    assert.equal(await status(waiting.ticket.id), 'released');
    await assert.rejects(markUsageDispatched(second, waiting.ticket), /ALREADY_DISPATCHED/);
    console.log('PASS expired pre-transport reservations cannot resume after reconciliation');

    const busyRef = randomUUID();
    const busy = await reserve(second, busyRef);
    assert.ok(busy.ok && await releaseUndispatchedUsage(second, busy.ticket));
    const admitted = await reserve(second, busyRef);
    assert.ok(admitted.ok);
    const dispatch = createTryOnDispatcher({
      markUsage: markUsageDispatched, releaseQuota: releaseProvenNoResultUsage,
      observe: observeTryOnTerminalResponse, releaseSlot: async () => {},
      dispatchSlot: async lease => { lease.phase = 'dispatched'; },
    });
    const lease = { token: randomUUID(), phase: 'reserved' as const, guard: 'test', tenantKey: 'tenant',
      globalKey: 'global', signal: new AbortController().signal };
    let sends = 0;
    const send = async () => {
      sends++;
      const hold = await lookupTryOn(first, owner, busyRef);
      assert.ok(hold?.transportAt && hold.leaseToken === lease.token);
      return new Response(null, { headers: { 'x-request-id': lease.token,
        'x-drapixai-admission-protocol': '1', 'x-drapixai-work-state': 'terminal' } });
    };
    await dispatch(second, admitted.ticket, lease, send);
    assert.ok((await lookupTryOn(first, owner, busyRef))?.terminalAt);
    await assert.rejects(dispatch(first, admitted.ticket, { ...lease, token: randomUUID() }, send), /ALREADY_DISPATCHED/);
    assert.equal(sends, 1);
    assert.equal(await status(admitted.ticket.id), 'reserved');
    await reconcileTryOns(second, new Date(Date.now() + 61000), slots);
    assert.equal(await status(admitted.ticket.id), 'released');
    console.log('PASS a busy retry dispatches once and crash after authenticated terminal receipt releases unclaimed quota');

    const makeResult = async () => {
      const ref = randomUUID(), claim = await reserve(second, ref);
      assert.ok(claim.ok);
      const ticket = claim.ticket, proof = randomBytes(32).toString('hex');
      await markUsageDispatched(second, ticket);
      const result = await commitTryOnResultUsage(second, ticket, { userId: user.id, apiKeyId: key.id,
        productId: owner.productId, requestId: ticket.requestId, status: 'generated', engine: 'synthetic' }, undefined, proof);
      assert.equal((await lookupTryOn(second, owner, ref))?.tryOnResultId, result.id);
      return { ticket, ack: (db: PrismaClient) => confirmDelivery(db, user.id, key.id, result.id, proof, () => true) };
    };
    const success = await makeResult();
    assert.deepEqual(await Promise.all([success.ack(first), success.ack(second)]), [true, true]);
    const expired = await makeResult();
    for (const entry of [success, expired]) {
      await second.usageReservation.update({ where: { id: entry.ticket.id }, data: { deliveryDue: new Date(Date.now() - 1) } });
      assert.equal(await entry.ack(first), false);
    }
    await Promise.all([releaseMissedDeliveries(first), releaseMissedDeliveries(second)]);
    assert.equal(await status(success.ticket.id), 'committed');
    assert.equal(await status(expired.ticket.id), 'released');
    assert.equal(await expired.ack(second), false);
    assert.equal((await second.usage.aggregate({ where: { apiKeyId: key.id }, _sum: { renderCount: true } }))._sum.renderCount, 1);
    assert.equal((await second.apiKey.findUniqueOrThrow({ where: { id: key.id } })).missedDeliveries, 1);
    assert.ok((await verifySecurityAuditChain(second)).valid);
    console.log('PASS duplicate receipts charge once, late receipts fail and concurrent expiry counts one miss');
  } finally {
    await Promise.all([first.$disconnect(), second.$disconnect()]);
  }
}
main().catch(e => { console.error(e.code || e.name, e.stack?.split('\n').filter((line:string) => line.includes('tryon-recovery-database-tests.ts:'))); process.exitCode = 1; });
