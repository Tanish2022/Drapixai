import { countFixtureAccounts } from '../lib/release-accounts';
import { merchantFactorReadable } from '../lib/merchant-mfa';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { requireDisposableDatabase } from '../lib/disposable-database';
import { CURRENT_TERMS, recordAccountTermsAcceptance } from '../lib/account-terms';
import { issueApiKeyForUser, issuePublicApiToken, resolveActiveApiKey, resolvePublicApiToken } from '../lib/api-key-auth';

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
  assert.equal(process.env.SMTP_HOST || '', '');
  assert.equal(new URL(process.env.REDIS_URL!).hostname, '127.0.0.1');
  process.env.DRAPIXAI_PUBLIC_REGISTRATION_ENABLED = '1';
  process.env.DRAPIXAI_MERCHANT_MFA_KEY = crypto.randomBytes(32).toString('hex');
  process.env.DRAPIXAI_AUTH_SYNC_TOKEN = crypto.randomBytes(32).toString('hex');
  process.env.DRAPIXAI_STOREFRONT_TOKEN_SECRET = crypto.randomBytes(32).toString('hex');
  const { prisma } = await import('../lib/prisma');
  const app = express();
  app.use(express.json());
  app.use('/auth', (await import('../routes/auth')).default);
  app.use('/account', (await import('../routes/account')).default);
  app.use('/analytics', (await import('../routes/analytics')).default);
  app.get('/shopify/status', ...(await import('../routes/shopify')).disabledShopifyStatus);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject));
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const password = 'Aa9!' + crypto.randomBytes(32).toString('base64url');
    const email = crypto.randomUUID() + '@example.invalid';
    const fixturesBefore = await countFixtureAccounts(prisma);
    const call = (path: string, bearer: string, body?: object) => fetch(origin + path, {
      method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json',
        'x-drapixai-dashboard-proxy-token': process.env.DRAPIXAI_DASHBOARD_PROXY_TOKEN! },
      body: body && JSON.stringify(body),
    });
    const challenge = await call('/auth/register/request-otp', '', { email });
    assert.equal(challenge.status, 200);
    const { debugOtp } = await challenge.json() as { debugOtp: string };
    assert.match(debugOtp, /^\d{6}$/);
    const registration = {
      email, password, companyName: 'Private QA Merchant',
      termsAcceptance: { accepted: true, version: CURRENT_TERMS.version, documentHash: CURRENT_TERMS.documentHash },
    };
    const wrongCode = debugOtp === '000000' ? '000001' : '000000';
    assert.equal((await call('/auth/register', '', { ...registration, otp: wrongCode })).status, 400);
    assert.equal(await prisma.user.count({ where: { email } }), 0);
    const registered = await call('/auth/register', '', { ...registration, otp: debugOtp });
    assert.equal(registered.status, 200);
    const { apiKey: session } = await registered.json() as { apiKey: string };
    assert.ok(typeof session === 'string' && session.length > 0);
    assert.equal((await call('/auth/register', '', { ...registration, otp: debugOtp })).status, 400);
    assert.equal(await prisma.user.count({ where: { email } }), 1);
    const owner = await prisma.user.findUniqueOrThrow({ where: { email } });
    assert.ok(owner.emailVerifiedAt);
    assert.equal(await countFixtureAccounts(prisma), fixturesBefore + 1);
    const summary = await call('/analytics/summary', session);
    assert.equal(summary.status, 200);
    const summaryBody = await summary.json() as { customerId: string; subscriptionStatus: string };
    assert.match(owner.customerId, /^DPX-[0-9A-F]{16}$/);
    assert.equal(summaryBody.customerId, owner.customerId);
    assert.equal(summaryBody.subscriptionStatus, 'inactive');
    console.log('PASS Real signup rejects the wrong OTP, creates one verified merchant and returns its customer ID on the inactive dashboard');
    const other = await prisma.user.create({ data: {
      email: crypto.randomUUID() + '@example.invalid', passwordHash: 'synthetic-only', planType: 'none'
    } });
    const result = { garmentId:'photo-1', productId:'shirt-1', engine:'synthetic', status:'approved' };
    await prisma.tryOnResult.createMany({data:[
      {...result, userId:other.id, warnings:[]},
      {...result, userId:owner.id, warnings:['detail warning']},
      {...result, userId:owner.id, warnings:[], rejectedAt:new Date()},
      {...result, userId:owner.id, warnings:[], status:'generated'}
    ]});
    const checkWorkspace = async (expected: { garmentId:string; productId:string; reviewed:boolean }[]) => {
      const [dashboard,profile] = await Promise.all(['/analytics/summary','/account/profile'].map(async path => {
        const response = await call(path + '?userId=' + other.id, session);
        assert.equal(response.status,200);
        return response.json() as Promise<{customerId:string;deliveredSetupResults?:unknown}>;
      }));
      assert.equal(dashboard.customerId,owner.customerId);
      assert.equal(profile.customerId,owner.customerId);
      assert.deepEqual(dashboard.deliveredSetupResults,expected);
    };
    await checkWorkspace([]);
    const credential = await resolveActiveApiKey(prisma,session);
    assert.ok(credential);
    const delivered = async (warnings:string[]) => {
      const identity = {userId:owner.id, apiKeyId:credential.id, requestId:crypto.randomUUID()};
      const preview = await prisma.tryOnResult.create({data:{...result,...identity,warnings,approvedAt:new Date()}});
      return prisma.usageReservation.create({data:{
        ...identity, kind:'tryon', status:'reserved', periodStart:new Date(), periodEnd:new Date(Date.now()+86400000),
        admittedAt:new Date(), dispatchedAt:new Date(), tryOnResultId:preview.id,
        quota:120, deliveryDue:new Date(Date.now()+300000), deliveryProof:crypto.randomBytes(32).toString('hex')
      }});
    };
    const clean = await delivered([]);
    await checkWorkspace([]);
    await prisma.usageReservation.update({where:{id:clean.id},data:{status:'committed',settledAt:new Date()}});
    await checkWorkspace([{garmentId:'photo-1',productId:'shirt-1',reviewed:true}]);
    const warned = await delivered(['new warning']);
    await prisma.usageReservation.update({where:{id:warned.id},data:{status:'committed',settledAt:new Date()}});
    await checkWorkspace([{garmentId:'photo-1',productId:'shirt-1',reviewed:false}]);
    console.log('PASS Concurrent profile and summary refresh ignore foreign IDs and exclude other stores, rejected, warned and unreviewed results');
    const machine = await issueApiKeyForUser(prisma, owner.id, { kind: 'manual' });
    assert.equal((await call('/shopify/status', machine)).status, 403);
    assert.equal((await fetch(origin + '/shopify/status', { headers: { authorization: 'Bearer ' + session } })).status, 403);
    assert.deepEqual(await (await call('/shopify/status', session)).json(), { enabled: false, installation: null });
    assert.equal((await call('/shopify/sync', session, {})).status, 404);
    const domain = 'setup.example.invalid';
    assert.equal((await call('/account/store', session, { domain, syncSource: 'manual' })).status, 200);
    const pending = await prisma.user.findUniqueOrThrow({ where: { id: owner.id } });
    assert.equal(pending.storeDomain, domain);
    assert.ok(pending.storeVerificationToken);
    assert.equal(pending.verifiedStoreDomain, null);
    console.log('PASS Disabled Shopify status requires proxy and dashboard. Store save does not verify ownership');
    const setupPath = '/account/security/authenticator/';
    // Both workspaces use the same proxy and source IP. A second key and
    // caller-supplied IDs must not create new budgets for the noisy account.
    await prisma.$transaction(tx => recordAccountTermsAcceptance(tx, other.id, registration.termsAcceptance, 'authenticated_account'));
    const noisy = await issueApiKeyForUser(prisma, other.id);
    const second = await issueApiKeyForUser(prisma, other.id, {deactivateExisting:false});
    const storeAttempt = (key: string) => call('/account/store?tenant=' + crypto.randomUUID(), key,
      {syncSource:'invalid',userId:owner.id});
    for (let i = 0; i < 20; i++) {
      assert.equal((await storeAttempt(i % 2 ? noisy : second)).status, 400);
    }
    const throttled = await storeAttempt(second);
    assert.equal(throttled.status, 429);
    assert.ok(Number(throttled.headers.get('retry-after')) > 0);
    assert.equal((await call('/account/security',noisy)).status,200);
    assert.equal((await call(setupPath+'unknown', noisy, {})).status,404);
    assert.equal((await storeAttempt(session)).status,400);
    assert.equal((await fetch(origin+'/account/security',{headers:{authorization:'Bearer '+session}})).status,403);
    console.log('PASS Store limit spans credential rotation without blocking security, reads or a second merchant through the same proxy');
    assert.equal((await call(setupPath + 'setup', machine, {password})).ok, false);
    assert.equal((await call(setupPath + 'setup', session, {password:'incorrect'})).status, 403);
    const start = await call(setupPath + 'setup', session, {password});
    assert.equal(start.status, 200);
    assert.match(start.headers.get('cache-control')!, /no-store/);
    const setup = await start.json() as {secret:string; ticket:string; recoveryCodes:string[]};
    assert.match(setup.secret, /^[A-Z2-7]{32}$/);
    assert.equal(new Set(setup.recoveryCodes).size, 6);
    assert.equal((await call(setupPath + 'confirm', session, {password, ticket:setup.ticket, code:'invalid'})).status, 403);
    assert.equal((await call(setupPath + 'confirm', session, {password, ticket:setup.ticket, code:totp(setup.secret)})).status, 200);
    assert.equal(await resolveActiveApiKey(prisma, session), null);
    assert.ok(await resolveActiveApiKey(prisma, machine));
    const stored = await prisma.merchantAuthenticator.findUniqueOrThrow({where:{userId:owner.id}});
    assert.ok(!stored.secretCipher.includes(setup.secret) && !stored.recoveryHash?.includes(setup.recoveryCodes[0]));
    console.log('PASS Enrollment requires dashboard access, the password and a valid authenticator; previous sessions expire and integration keys survive');

    const originLogin = await fetch(new URL('/auth/login', origin), {
      method: 'POST', headers: { origin: 'https://shop.example.invalid', 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(originLogin.status, 403);
    assert.deepEqual(await originLogin.json(), { error: 'USE_DASHBOARD_SESSION' });
    const login = (mfaCode?: string) => call('/auth/login','',{email,password,mfaCode});
    assert.equal((await login()).status, 401);
    const googleLogin = await fetch(origin + '/auth/oauth/google', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-drapixai-auth-sync-token': process.env.DRAPIXAI_AUTH_SYNC_TOKEN },
      body: JSON.stringify({email,issueNewKey:true}),
    });
    assert.equal(googleLogin.status, 403);
    // Enroll in the current window, then wait for a fresh authenticator code.
    // A previous-window code can expire while the API verifies the password.
    // A new deployment must still authenticate an existing enrollment. Rotate
    // only these disposable fixture keys and leave the stored factor untouched.
    const enrollmentKey = process.env.DRAPIXAI_MERCHANT_MFA_KEY;
    delete process.env.DRAPIXAI_MERCHANT_MFA_PREVIOUS_KEY;
    process.env.DRAPIXAI_MERCHANT_MFA_KEY = crypto.randomBytes(32).toString('hex');
    assert.equal(merchantFactorReadable(owner.id, stored.secretCipher), false);
    process.env.DRAPIXAI_MERCHANT_MFA_PREVIOUS_KEY = enrollmentKey;
    assert.equal(merchantFactorReadable(owner.id, stored.secretCipher), true);
    const untouched = await prisma.merchantAuthenticator.findUniqueOrThrow({where:{userId:owner.id}});
    assert.ok(untouched.lastCounter === stored.lastCounter && untouched.secretCipher === stored.secretCipher &&
      untouched.recoveryHash === stored.recoveryHash);
    const freshAt = (Number(stored.lastCounter)+1)*30000;
    if (freshAt > Date.now()) await new Promise(resolve => setTimeout(resolve, freshAt-Date.now()+100));
    const valid = totp(setup.secret);
    const accepted = await login(valid);
    assert.equal(accepted.status, 200);
    console.log('PASS Read-only preflight preserves the enrollment and the previous key supports fresh sign-in after rotation');
    const dashboard = (await accepted.json() as {apiKey:string}).apiKey;
    const profile = await (await call('/account/profile', dashboard)).json() as any;
    assert.equal(profile.domain, domain);
    assert.equal(profile.storeVerified, false);
    assert.equal(profile.storeVerificationToken, pending.storeVerificationToken);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).storeDomain, null);
    console.log('PASS Fresh MFA sign-in retains the pending domain and challenge only for its owner');
    assert.equal((await login(valid)).status, 401);
    const settings = await call('/account/security', dashboard);
    assert.deepEqual(Object.keys(await settings.json() as object).sort(), ['available','enabled','manualKey','operator']);
    console.log('PASS Password-only and Google-only login are denied after enrollment; a valid authenticator signs in exactly once');

    const recipient = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 });
    const publicKey = recipient.publicKey.export({ format: 'pem', type: 'spki' });
    const manage = (action:string, key:string, mfaCode?:string) => call('/analytics/api-key/' + action,key,{mfaCode, publicKey});
    assert.equal((await manage('rotate', machine)).status,403);
    assert.equal((await manage('rotate', dashboard)).status,403);
    const rotations = await Promise.all([manage('rotate',dashboard,setup.recoveryCodes[0]), manage('rotate',dashboard,setup.recoveryCodes[0])]);
    assert.deepEqual(rotations.map(r=>r.status).sort(),[200,403]);
    const sealed = await rotations.find(r=>r.ok)!.json() as { encryptedKey: string };
    assert.ok(!('apiKey' in sealed));
    const newMachine = crypto.privateDecrypt({ key: recipient.privateKey, oaepHash: 'sha256' }, Buffer.from(sealed.encryptedKey, 'base64')).toString();
    const active = await resolveActiveApiKey(prisma,newMachine);
    assert.ok(active);
    assert.equal(await resolveActiveApiKey(prisma,machine),null);
    const token = issuePublicApiToken({apiKeyId:active.id,userId:owner.id,environment:'sandbox',scopes:['api:usage'],productIds:[]});
    assert.ok(await resolvePublicApiToken(prisma,token));
    assert.equal((await manage('revoke',dashboard,setup.recoveryCodes[1])).status,200);
    assert.equal(await resolvePublicApiToken(prisma,token),null);
    console.log('PASS One recovery code authorizes only one concurrent rotation; revocation also invalidates outstanding API tokens');
    await prisma.user.update({ where: { id: owner.id }, data: { planType: 'api_metered' } });
    const funded = (action: string, index: number, body: object) => call('/analytics/developer-keys/'+action,
      dashboard, { publicKey, mfaCode: setup.recoveryCodes[index], ...body });
    const terms = { fundingMode: 'prepaid', quality: 'standard', monthlyLimitMinor: 1600 };
    await prisma.apiKey.createMany({data:Array.from({length:9},()=>({
      userId:owner.id,kind:'manual',domainWhitelist:'server.invalid',keyHash:crypto.randomBytes(32).toString('hex'),
      fundingMode:'prepaid',serviceQuality:'standard',monthlyLimitMinor:1600
    }))});
    assert.equal((await funded('create', 3, { ...terms, quality:'hd' })).status, 400);
    assert.equal((await funded('create', 3, {...terms,mfaCode:''})).status,403);
    const created = await funded('create', 3, terms);
    assert.equal(created.status, 200);
    const eleventh=await funded('create',3,{...terms,mfaCode:totp(setup.secret,1)});
    assert.equal(eleventh.status,409);
    assert.equal((await eleventh.json() as {error:string}).error,'KEY_LIMIT');
    assert.equal(await prisma.apiKey.count({where:{userId:owner.id,kind:'manual',isActive:true}}),10);
    console.log('PASS MFA guards key ten and active key eleven is rejected');
    const info = await created.json() as {id:number;encryptedKey:string};
    assert.ok(info.encryptedKey && !('apiKey' in info));
    const snapshot = await call('/analytics/developer-keys',dashboard);
    assert.equal(snapshot.status,200);
    const {keys} = await snapshot.json() as {keys: Array<{id:number;spentMinor:number;heldMinor:number;remainingMinor:number}>};
    const budget = keys.find(k => k.id === info.id);
    assert.deepEqual([budget?.spentMinor,budget?.heldMinor,budget?.remainingMinor],[0,0,1600]);
    assert.equal((await funded('limit', 4, {keyId:info.id,...terms,fundingMode:'postpaid'})).status,409);
    assert.equal((await funded('limit', 4, { keyId: info.id, monthlyLimitMinor: 0 })).status, 200);
    assert.equal((await prisma.apiKey.findUniqueOrThrow({ where: { id: info.id } })).monthlyLimitMinor, 0);
    assert.equal((await funded('revoke', 5, { keyId: info.id })).status, 200);
    await prisma.developerAccount.delete({ where: { userId: owner.id } });
    console.log('PASS MFA-protected funded key creation, sealed handoff, budget change and revocation');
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
