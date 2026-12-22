import assert from 'assert';
import { createClient } from 'redis';
import { claimWebhookDelivery } from '../services/webhooks';

const main = async () => {
  // This suite deletes concurrency keys. Never infer a disposable target from
  // localhost defaults or from an application's normal Redis configuration.
  const redisUrl = process.env.REDIS_URL || '';
  let loopback = false;
  try {
    const target = new URL(redisUrl);
    loopback = ['redis:', 'rediss:'].includes(target.protocol)
      && ['localhost', '127.0.0.1', '::1', '[::1]'].includes(target.hostname);
  } catch { /* Reject missing or invalid endpoints below without logging secrets. */ }
  if (!loopback || process.env.DRAPIXAI_DISPOSABLE_REDIS_APPROVAL !== 'I_ACKNOWLEDGE_DISPOSABLE_REDIS') {
    throw new Error('Distributed security tests require an explicitly approved loopback disposable REDIS_URL');
  }
  process.env.NODE_ENV = 'test';
  process.env.DRAPIXAI_MAX_CONCURRENT_TRYONS = '3';
  process.env.DRAPIXAI_TENANT_MAX_CONCURRENT_TRYONS = '1';
  process.env.DRAPIXAI_TRYON_SLOT_LEASE_MS = '30000';

  const controlRedis = createClient({ url: redisUrl, socket: { connectTimeout: 3000, reconnectStrategy: false } });
  controlRedis.on('error', () => undefined);
  try {
    await controlRedis.connect();
  } catch {
    throw new Error('DISTRIBUTED_SECURITY_REDIS_UNAVAILABLE: start the approved isolated test instance.');
  }
  const keys = await controlRedis.keys('drapixai:tryon-concurrency:*');
  if (keys.length > 0) await controlRedis.del(keys);

  const concurrency = await import('../lib/tryon-concurrency');
  process.env.DRAPIXAI_TRYON_ADMISSION_EPOCH = (await import('node:crypto')).randomUUID();
  await concurrency.acknowledgeTryOnWorkersIdle(controlRedis, await concurrency.redisRunId(controlRedis), 'owned-disposable-fixture');
  const first = await concurrency.acquireTryOnSlot(101);
  assert.equal(first.ok, true);
  const sameTenant = await concurrency.acquireTryOnSlot(101);
  assert.deepStrictEqual(sameTenant, { ok: false, reason: 'TENANT_CONCURRENCY_LIMIT' });

  const second = await concurrency.acquireTryOnSlot(102);
  const third = await concurrency.acquireTryOnSlot(103);
  assert.equal(second.ok, true);
  assert.equal(third.ok, true);
  const globalOverflow = await concurrency.acquireTryOnSlot(104);
  assert.deepStrictEqual(globalOverflow, { ok: false, reason: 'GLOBAL_CAPACITY_BUSY' });

  if (first.ok) await concurrency.releaseTryOnSlot(first.lease);
  const afterRelease = await concurrency.acquireTryOnSlot(104);
  assert.equal(afterRelease.ok, true, 'A released GPU slot must become available immediately');

  for (const result of [second, third, afterRelease]) {
    if (result.ok) await concurrency.releaseTryOnSlot(result.lease);
  }
  console.log('PASS tenant and global concurrency limits with immediate release');

  // A crashed API process cannot release its lease. The next request must reclaim
  // the expired ZSET member instead of leaving a tenant or the GPU permanently full.
  process.env.DRAPIXAI_TRYON_SLOT_LEASE_MS = '25';
  const expiringLease = await concurrency.acquireTryOnSlot(201);
  assert.equal(expiringLease.ok, true);
  if (expiringLease.ok) concurrency.stopTryOnHeartbeatForTests(expiringLease.lease);
  await new Promise((resolve) => setTimeout(resolve, 80));
  const afterExpiry = await concurrency.acquireTryOnSlot(201);
  assert.equal(afterExpiry.ok, true, 'An expired GPU slot must be reclaimed after a process crash');
  for (const result of [expiringLease, afterExpiry]) {
    if (result.ok) await concurrency.releaseTryOnSlot(result.lease);
  }
  await concurrency.closeTryOnConcurrencyForTests();
  console.log('PASS expired lease reclaimed after heartbeat loss');
  try {
    const { verifyPreviewRecovery } = await import('./preview-recovery-tests');
    await verifyPreviewRecovery(controlRedis);
    const { verifyRateLimitRedis } = await import('./rate-limit-redis-tests');
    await verifyRateLimitRedis(controlRedis, redisUrl);
  } finally {
    await controlRedis.quit();
  }

  let claimed = false;
  const mockPrisma = {
    webhookDelivery: {
      updateMany: async () => {
        if (claimed) return { count: 0 };
        claimed = true;
        return { count: 1 };
      },
    },
  } as any;
  const now = new Date();
  const staleAt = new Date(now.getTime() - 300_000);
  const [claimA, claimB] = await Promise.all([
    claimWebhookDelivery(mockPrisma, 'delivery-1', 0, now, staleAt),
    claimWebhookDelivery(mockPrisma, 'delivery-1', 0, now, staleAt),
  ]);
  assert.deepStrictEqual([claimA.count, claimB.count].sort(), [0, 1], 'Only one API replica may claim a webhook delivery');
  console.log('PASS exactly one replica claims a webhook delivery');

  console.log('Distributed concurrency and webhook claim tests passed.');
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
