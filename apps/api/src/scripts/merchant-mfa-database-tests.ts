import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { requireDisposableDatabase } from '../lib/disposable-database';
import { CURRENT_TERMS, recordAccountTermsAcceptance } from '../lib/account-terms';
import { issueApiKeyForUser, issuePublicApiToken, resolveActiveApiKey, resolvePublicApiToken } from '../lib/api-key-auth';
import { hashPassword } from '../lib/password-hash';

function totp(seed: string, offset = 0) {
  const bits = [...seed].map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const secret = Buffer.from(bits.match(/.{8}/g)!.map(byte => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset));
  const mac = crypto.createHmac('sha1', secret).update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1000000).padStart(6, '0');
}

async function main() {
  requireDisposableDatabase(process.env);
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(new URL(process.env.REDIS_URL!).hostname, '127.0.0.1');
  process.env.DRAPIXAI_MERCHANT_MFA_KEY = crypto.randomBytes(32).toString('hex');
  process.env.DRAPIXAI_STOREFRONT_TOKEN_SECRET = crypto.randomBytes(32).toString('hex');
  const { prisma } = await import('../lib/prisma');
  const app = express();
  app.use(express.json());
  app.use('/auth', (await import('../routes/auth')).default);
  app.use('/account', (await import('../routes/account')).default);
  app.use('/analytics', (await import('../routes/analytics')).default);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject));
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const password = crypto.randomBytes(32).toString('base64url');
    const email = crypto.randomUUID() + '@example.invalid';
    const owner = await prisma.user.create({ data: { email, passwordHash: await hashPassword(password), emailVerifiedAt: new Date() } });
    await prisma.$transaction(tx => recordAccountTermsAcceptance(tx, owner.id, {
      accepted: true, version: CURRENT_TERMS.version, documentHash: CURRENT_TERMS.documentHash,
    }, 'authenticated_account'));
    const session = await issueApiKeyForUser(prisma, owner.id);
    const machine = await issueApiKeyForUser(prisma, owner.id, { kind: 'manual' });
    const call = (path: string, bearer: string, body?: object) => fetch(origin + path, {
      method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json',
        'x-drapixai-dashboard-proxy-token': process.env.DRAPIXAI_DASHBOARD_PROXY_TOKEN! },
      body: body && JSON.stringify(body),
    });
    const setupPath = '/account/security/authenticator/';
    assert.equal((await call(setupPath + 'setup', machine, {password})).ok, false);
    assert.equal((await call(setupPath + 'setup', session, {password:'incorrect'})).status, 403);
    const start = await call(setupPath + 'setup', session, {password});
    assert.equal(start.status, 200);
    assert.match(start.headers.get('cache-control')!, /no-store/);
    const setup = await start.json() as {secret:string; ticket:string; recoveryCodes:string[]};
    assert.match(setup.secret, /^[A-Z2-7]{32}$/);
    assert.equal(new Set(setup.recoveryCodes).size, 6);
    assert.equal((await call(setupPath + 'confirm', session, {password, ticket:setup.ticket, code:'invalid'})).status, 403);
    assert.equal((await call(setupPath + 'confirm', session, {password, ticket:setup.ticket, code:totp(setup.secret,-1)})).status, 200);
    assert.equal(await resolveActiveApiKey(prisma, session), null);
    assert.ok(await resolveActiveApiKey(prisma, machine));
    const stored = await prisma.merchantAuthenticator.findUniqueOrThrow({where:{userId:owner.id}});
    assert.ok(!stored.secretCipher.includes(setup.secret) && !stored.recoveryHash?.includes(setup.recoveryCodes[0]));
    console.log('PASS Enrollment requires dashboard access, the password and a valid authenticator; previous sessions expire and integration keys survive');

    const login = (mfaCode?: string) => call('/auth/login','',{email,password,mfaCode});
    assert.equal((await login()).status, 401);
    assert.equal((await call('/auth/oauth/google','',{email,issueNewKey:true})).status, 403);
    const valid = totp(setup.secret);
    const accepted = await login(valid);
    assert.equal(accepted.status, 200);
    const dashboard = (await accepted.json() as {apiKey:string}).apiKey;
    assert.equal((await login(valid)).status, 401);
    const settings = await call('/account/security', dashboard);
    assert.deepEqual(Object.keys(await settings.json() as object).sort(), ['available','enabled','manualKey','operator']);
    console.log('PASS Password-only and Google-only login are denied after enrollment; a valid authenticator signs in exactly once');

    const manage = (action:string, key:string, mfaCode?:string) => call('/analytics/api-key/' + action,key,{mfaCode});
    assert.equal((await manage('rotate', machine)).status,403);
    assert.equal((await manage('rotate', dashboard)).status,403);
    const rotations = await Promise.all([manage('rotate',dashboard,setup.recoveryCodes[0]), manage('rotate',dashboard,setup.recoveryCodes[0])]);
    assert.deepEqual(rotations.map(r=>r.status).sort(),[200,403]);
    const newMachine = (await rotations.find(r=>r.ok)!.json() as {apiKey:string}).apiKey;
    const active = await resolveActiveApiKey(prisma,newMachine);
    assert.ok(active);
    assert.equal(await resolveActiveApiKey(prisma,machine),null);
    const token = issuePublicApiToken({apiKeyId:active.id,userId:owner.id,environment:'sandbox',scopes:['api:usage'],productIds:[]});
    assert.ok(await resolvePublicApiToken(prisma,token));
    assert.equal((await manage('revoke',dashboard,setup.recoveryCodes[1])).status,200);
    assert.equal(await resolvePublicApiToken(prisma,token),null);
    console.log('PASS One recovery code authorizes only one concurrent rotation; revocation also invalidates outstanding API tokens');
    assert.equal((await call(setupPath+'disable',dashboard,{password,code:setup.recoveryCodes[0]})).status,403);
    assert.equal((await call(setupPath+'disable',dashboard,{password,code:setup.recoveryCodes[2]})).status,200);
    assert.equal(await resolveActiveApiKey(prisma,dashboard),null);
    assert.equal((await login()).status,200);
    console.log('PASS Disabling requires a fresh factor, revokes the dashboard session and restores password sign-in');
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await (await import('../lib/rate-limit')).closeRateLimitForTests();
    await prisma.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
