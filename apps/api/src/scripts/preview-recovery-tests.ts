import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { createClient } from 'redis';
import type { UsageReservation } from '@prisma/client';
import { DeletionAlerts } from '../lib/deletion-alerts';
import { PreviewRecovery } from '../services/preview-recovery';
import { deliveryDigest } from '../lib/quota-reservations';

export async function verifyPreviewRecovery(cache: ReturnType<typeof createClient>) {
  let now = Date.now() + 60_000;
  const ticket = { id: randomUUID(), userId: 11, apiKeyId: 22, requestId: randomUUID(), kind: 'tryon' as const };
  const secret = randomBytes(32), session = randomBytes(32).toString('hex');
  const nonce = randomBytes(32).toString('hex'), bytes = randomBytes(128);
  const proof = deliveryDigest(nonce, createHash('sha256').update(bytes).digest('hex'));
  const row = { ...ticket, tryOnResultId: 123, deliveryProof: proof, status: 'reserved',
    deliveryDue: new Date(now + 300000) } as UsageReservation;
  const sent = new Set<string>();
  let fail = true;
  const alerts = () => new DeletionAlerts(cache, { founder: 1, technicalLead: 2 }, async message => {
    if (message.channel === 'whatsapp' && message.recipient === 'technicalLead' && fail) {
      fail = false;
      throw Error('synthetic outage');
    }
    sent.add(message.deliveryId);
  }, () => now);
  const vault = () => new PreviewRecovery(cache, secret, alerts(), () => now);
  const yes = async () => true;
  await assert.rejects(vault().save(ticket, session, bytes, nonce, now - 300000), /UNAVAILABLE/);
  await vault().save(ticket, session, bytes, nonce, now - 299000);
  const index = 'drapixai:{private-previews}:expiry';
  const [id] = await cache.zRange(index, 0, 0);
  const object = index + ':' + id;
  const sealed = Buffer.from((await cache.get(object))!, 'base64');
  assert.ok(!sealed.includes(bytes) && !sealed.includes(Buffer.from(nonce,'hex')));
  assert.equal(await vault().read(row, session, async () => false), null);
  assert.equal(await vault().read(row, 'a'.repeat(64), yes), null);
  assert.equal(await vault().read({ ...row, userId: 99 }, session, yes), null);
  now += 999;
  assert.deepEqual(await vault().read(row, session, yes), { bytes, nonce });
  now++;
  assert.equal(await vault().read(row, session, yes), null);
  await vault().sweep();
  assert.equal(await cache.exists(object), 0);
  console.log('PASS encrypted restart recovery binds session, consent and tenant until the exact offline deadline');

  await vault().save(ticket, session, bytes, nonce);
  now += 1000;
  row.status = 'committed';
  row.settledAt = new Date(now);
  const confirm = () => vault().confirm({ usageReservation: { findFirst: async () => row } } as any, 11, 22, 123);
  await confirm();
  now += 1799999;
  await confirm();
  assert.deepEqual((await vault().read(row, session, yes))?.bytes, bytes);
  now++;
  assert.equal(await vault().read(row, session, yes), null);
  assert.equal(await cache.zScore(index,id), now);
  console.log('PASS confirmed expiry stays fixed at 30 minutes across reconnections and repeated acknowledgements');

  const offline = new Proxy(cache, { get(target, prop) {
    if (prop === 'eval') return async () => { throw Error('simulated storage failure'); };
    const value = Reflect.get(target, prop);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  await new PreviewRecovery(offline, secret, alerts(), () => now).sweep();
  assert.equal(sent.size, 5);
  assert.equal(await cache.exists(object), 1);
  now += 10000;
  await vault().sweep();
  assert.equal(await cache.exists(object), 0);
  assert.equal(await cache.zCard(index), 0);
  now += 20000;
  await alerts().tick();
  assert.equal(sent.size, 6);
  const incident = [...sent][0].split(':')[0];
  for (const role of ['founder','technicalLead']) for (const channel of ['email','whatsapp','dashboard']) {
    assert.ok(sent.has([incident, role, channel, '0'].join(':')));
  }
  now += 270000;
  await alerts().tick();
  assert.equal(sent.size, 12);
  assert.equal(await alerts().acknowledge(incident, { userId: 2, mfaVerified: true }), true);
  now += 3600000;
  await alerts().tick();
  assert.equal(sent.size, 12);
  console.log('PASS failed deletion alerts both responders, retries the failed channel and verifies removal at +10 seconds');
}
