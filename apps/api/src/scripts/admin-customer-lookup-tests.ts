import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { requireDisposableDatabase } from '../lib/disposable-database';
import { CURRENT_TERMS, recordAccountTermsAcceptance } from '../lib/account-terms';
import { issueApiKeyForUser } from '../lib/api-key-auth';
import { ADMIN_MFA_SCOPE } from '../lib/admin-mfa';

async function main() {
  requireDisposableDatabase(process.env);
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.DRAPIXAI_BILLING_HTTP_FIXTURE, 'I_ACKNOWLEDGE_DISPOSABLE_BILLING_HTTP');
  assert.equal(new URL(process.env.REDIS_URL!).hostname, '127.0.0.1');
  const proxyToken = process.env.DRAPIXAI_DASHBOARD_PROXY_TOKEN;
  assert.ok(proxyToken);
  const { prisma } = await import('../lib/prisma');
  const { default: admin } = await import('../routes/admin');
  const { default: account } = await import('../routes/account');
  const { default: analytics } = await import('../routes/analytics');
  const app = express();
  app.use(express.json());
  app.use('/admin', admin);
  app.use('/account', account);
  app.use('/analytics', analytics);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject));
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const marker = crypto.randomUUID();
    const createAccount = async (role: 'brand_admin' | 'system_admin') => {
      const user = await prisma.user.create({ data: {
        email: role + '-' + marker + '@example.invalid', passwordHash: 'synthetic-never-used',
        role, emailVerifiedAt: new Date(), companyName: 'Test shop', planType: 'none',
      } });
      await prisma.$transaction(tx => recordAccountTermsAcceptance(tx, user.id, {
        accepted: true, version: CURRENT_TERMS.version, documentHash: CURRENT_TERMS.documentHash,
      }, 'authenticated_account'));
      return user;
    };
    const merchant = await createAccount('brand_admin');
    const operator = await createAccount('system_admin');
    process.env.DRAPIXAI_ADMIN_EMAIL = operator.email;
    const merchantKey = await issueApiKeyForUser(prisma, merchant.id);
    const weakAdminKey = await issueApiKeyForUser(prisma, operator.id);
    const adminKey = await issueApiKeyForUser(prisma, operator.id, { scopes: ['dashboard', ADMIN_MFA_SCOPE], deactivateExisting: false });
    const lookup = (id: unknown, key?: string) => fetch(origin + '/admin/customers/lookup', {
      method: 'POST', headers: { 'content-type': 'application/json', ...(key && { authorization: 'Bearer ' + key }) },
      body: JSON.stringify({customerId: id}),
    });
    assert.equal((await lookup(merchant.customerId)).status, 401);
    assert.equal((await lookup(merchant.customerId, merchantKey)).status, 403);
    assert.equal((await lookup(merchant.customerId, weakAdminKey)).status, 403);
    assert.equal((await lookup(merchant.customerId.slice(0, -1), adminKey)).status, 400);
    assert.equal((await lookup(operator.customerId, adminKey)).status, 404);
    console.log('PASS The exact customer lookup requires an MFA admin session and excludes partial IDs and internal staff');

    // Nonempty rows in both workspaces catch missing tenant predicates or
    // accidental row multiplication in the dashboard's aggregate query.
    for (const userId of [merchant.id, operator.id]) {
      await prisma.garment.createMany({ data: [
        { userId, garmentId: 'ready', originalHash: marker, status: 'ready', cacheKey: 'fixture' },
        { userId, garmentId: 'photo', originalHash: marker, thumbnailUrl: 'fixture' },
        { userId, garmentId: 'empty', originalHash: marker, status: 'ready' },
      ] });
      await prisma.catalogProduct.create({ data: { userId, productId: 'fixture' } });
      await prisma.garmentMatch.createMany({ data: [
        { userId, garmentId: 'ready', suggestedProductId: 'fixture', confirmedProductId: 'fixture', status: 'confirmed' },
        { userId, garmentId: 'photo', suggestedProductId: 'fixture' },
      ] });
      await prisma.tryOnResult.createMany({ data: [
        { userId, engine: 'fixture', status: 'approved' },
        { userId, engine: 'fixture', status: 'rejected' },
      ] });
    }
    const ownerHeaders = { authorization: 'Bearer ' + merchantKey, 'x-drapixai-dashboard-proxy-token': proxyToken };
    assert.equal((await fetch(origin + '/account/profile', { headers: { 'x-drapixai-dashboard-proxy-token': proxyToken } })).status, 401);
    for (const route of ['/account/profile', '/analytics/summary']) {
      const response = await fetch(origin + route + '?customerId=' + operator.customerId, {headers: ownerHeaders});
      assert.equal(response.status, 200);
      const body = await response.json() as Record<string, unknown>;
      assert.equal(body.customerId, merchant.customerId);
      if (route === '/analytics/summary') {
        assert.deepEqual([
          body.uploadedGarmentCount, body.cacheReadyGarmentCount, body.discoveredProductCount,
          body.suggestedMatchCount, body.confirmedMatchCount, body.approvedTryOnResultCount,
        ], [2, 1, 1, 2, 1, 1]);
      }
    }
    for (const kind of ['manual', 'shopify'] as const) {
      const serviceKey = await issueApiKeyForUser(prisma, merchant.id, { kind });
      for (const route of ['/account/profile', '/analytics/summary']) {
        const response = await fetch(origin + route, { headers: { ...ownerHeaders, authorization: 'Bearer ' + serviceKey } });
        assert.equal(response.status, 403);
        assert.deepEqual(await response.json(), { error: 'DASHBOARD_CREDENTIAL_REQUIRED' });
      }
    }
    console.log('PASS Storefront and integration keys cannot read the customer profile or dashboard summary');
    const edit = await fetch(origin + '/account/profile', {
      method: 'POST', headers: {...ownerHeaders, 'content-type': 'application/json'},
      body: JSON.stringify({ companyName: 'Updated test shop', customerId: operator.customerId }),
    });
    assert.ok(edit.ok);
    console.log('PASS Dashboard and profile return the signed-in merchant’s own customer ID and ignore attempts to reassign it');

    const end = new Date(Date.now() + 86400000);
    await prisma.user.update({where: {id: merchant.id}, data: {
      planType: 'starter', subscriptionProvider: 'razorpay', subscriptionStatus: 'non_renewing',
      subscriptionCurrentPeriodEndsAt: end,
    }});
    const found = await lookup('  ' + merchant.customerId.toLowerCase() + '  ', adminKey);
    assert.equal(found.status, 200);
    assert.match(found.headers.get('cache-control') || '', /no-store/);
    assert.deepEqual(await found.json(), {
      customerId: merchant.customerId, companyName: 'Updated test shop', email: merchant.email, mobileNumber: null,
      planName: 'Starter', active: true, subscriptionStatus: 'non_renewing', validUntil: end.toISOString(),
    });
    await prisma.user.update({ where: {id: merchant.id}, data: { subscriptionCurrentPeriodEndsAt: new Date(Date.now() - 60000) } });
    const expired = await lookup(merchant.customerId, adminKey);
    assert.equal(expired.status, 200);
    assert.equal((await expired.json() as { active: boolean }).active, false);
    const audit = await prisma.securityAuditLog.findMany({where: {actorUserId: operator.id, action: 'admin.customer.lookup'}});
    assert.equal(audit.length, 3);
    assert.equal(audit.filter(entry => entry.targetId === String(merchant.id)).length, 2);
    console.log('PASS Support sees the current profile and paid-through access, including expiry, through an audited exact match');
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    const { closeRateLimitForTests } = await import('../lib/rate-limit');
    await closeRateLimitForTests();
    await prisma.$disconnect();
  }
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
