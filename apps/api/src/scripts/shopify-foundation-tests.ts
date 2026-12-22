import assert from 'assert';
import crypto from 'crypto';

process.env.SHOPIFY_API_SECRET = 'shopify-test-secret-with-more-than-32-characters';
process.env.DRAPIXAI_SHOPIFY_STATE_SECRET = 'shopify-state-secret-with-more-than-32-characters';
process.env.DRAPIXAI_SHOPIFY_TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
process.env.DRAPIXAI_SHOPIFY_IMAGE_HOSTS = 'cdn.shopify.com,*.shopifycdn.com';

import {
  createShopifyState,
  hashLinkToken,
  normalizeShopDomain,
  normalizeOriginHost,
  readCookie,
  verifyShopifyAppProxyQuery,
  verifyShopifyQueryHmac,
  verifyShopifyState,
  verifyShopifyWebhookHmac,
} from '../lib/shopify-auth';
import { decryptShopifySecret, encryptShopifySecret } from '../lib/shopify-crypto';
import { validateShopifyImageUrl } from '../services/catalog-preparation';
import { parseShopifyOfflineTokens } from '../services/shopify-tokens';
import { shopifyWebhookHandler } from '../routes/shopify-webhooks';
import { confirmDelivery } from '../lib/quota-reservations';
import type { PrismaClient } from '@prisma/client';
import type { Request, Response } from 'express';

assert.strictEqual(normalizeShopDomain('https://Demo-Store.myshopify.com/admin'), 'demo-store.myshopify.com');
assert.strictEqual(normalizeShopDomain('demo-store.example.com'), null);
process.env.DRAPIXAI_NEON_INTEGRATION = '1';
process.env.DRAPIXAI_SHOPIFY_DEV_STORE = 'demo-store.myshopify.com';
assert.strictEqual(normalizeShopDomain('demo-store.myshopify.com'), 'demo-store.myshopify.com');
assert.strictEqual(normalizeShopDomain('different-store.myshopify.com'), null);
delete process.env.DRAPIXAI_SHOPIFY_DEV_STORE;
assert.strictEqual(normalizeShopDomain('demo-store.myshopify.com'), null);
delete process.env.DRAPIXAI_NEON_INTEGRATION;

const rawWithoutHmac = 'shop=demo-store.myshopify.com&timestamp=1783890000';
const queryHmac = crypto.createHmac('sha256', process.env.SHOPIFY_API_SECRET).update(rawWithoutHmac).digest('hex');
assert.strictEqual(verifyShopifyQueryHmac(`${rawWithoutHmac}&hmac=${queryHmac}`), true);
assert.strictEqual(verifyShopifyQueryHmac(`${rawWithoutHmac}&hmac=${queryHmac}&hmac=${queryHmac}`), false);
assert.strictEqual(verifyShopifyQueryHmac(`${rawWithoutHmac}&hmac=${'0'.repeat(64)}`), false);

const appProxyTimestamp = Math.floor(Date.now() / 1000);
const appProxyMessage = `logged_in_customer_id=path_prefix=/apps/drapixaishop=demo-store.myshopify.comtimestamp=${appProxyTimestamp}`;
const appProxySignature = crypto
  .createHmac('sha256', process.env.SHOPIFY_API_SECRET)
  .update(appProxyMessage)
  .digest('hex');
const appProxyQuery = `shop=demo-store.myshopify.com&logged_in_customer_id=&path_prefix=%2Fapps%2Fdrapixai&timestamp=${appProxyTimestamp}&signature=${appProxySignature}`;
assert.strictEqual(verifyShopifyAppProxyQuery(appProxyQuery), true);
assert.strictEqual(verifyShopifyAppProxyQuery(`${appProxyQuery}&signature=${appProxySignature}`), false);
assert.strictEqual(
  verifyShopifyAppProxyQuery(appProxyQuery.replace('demo-store', 'attacker-store')),
  false,
);
assert.strictEqual(
  verifyShopifyAppProxyQuery(`shop=demo-store.myshopify.com&timestamp=1&signature=${appProxySignature}`),
  false,
);

const state = createShopifyState('demo-store.myshopify.com');
assert.strictEqual(verifyShopifyState(state.state)?.shop, 'demo-store.myshopify.com');
assert.strictEqual(verifyShopifyState(`${state.state}broken`), null);
assert.strictEqual(verifyShopifyState(`${state.state}.ignored`), null, 'Extra state segments must fail closed');
const signState = (payload: unknown) => {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${encoded}.${crypto.createHmac('sha256', process.env.DRAPIXAI_SHOPIFY_STATE_SECRET!).update(encoded).digest('base64url')}`;
};
for (const payload of [
  { shop: 'demo-store.myshopify.com', nonce: state.nonce },
  { shop: 'demo-store.myshopify.com', nonce: state.nonce, exp: null },
  { shop: 'demo-store.myshopify.com', nonce: state.nonce, exp: 'later' },
  { shop: 'demo-store.myshopify.com', nonce: state.nonce, exp: Math.floor(Date.now()/1000)-1 },
  { shop: 'evil.example', nonce: state.nonce, exp: Math.floor(Date.now()/1000)+60 },
]) assert.strictEqual(verifyShopifyState(signState(payload)), null);
assert.doesNotThrow(() => readCookie('drapixai_shopify_state=%invalid', 'drapixai_shopify_state'));
assert.strictEqual(readCookie('drapixai_shopify_state=%invalid', 'drapixai_shopify_state'), null);
assert.strictEqual(readCookie('drapixai_shopify_state=a; drapixai_shopify_state=b', 'drapixai_shopify_state'), null);

const secret = 'shpat_test_offline_token';
const encrypted = encryptShopifySecret(secret);
assert.notStrictEqual(encrypted, secret);
assert.strictEqual(decryptShopifySecret(encrypted), secret);

assert.strictEqual(hashLinkToken('one-time-token'), hashLinkToken('one-time-token'));
assert.notStrictEqual(hashLinkToken('one-time-token'), hashLinkToken('different-token'));

const webhookBody = Buffer.from('{"id":123}');
const webhookHmac = crypto.createHmac('sha256', process.env.SHOPIFY_API_SECRET).update(webhookBody).digest('base64');
assert.strictEqual(verifyShopifyWebhookHmac(webhookBody, webhookHmac), true);
assert.strictEqual(verifyShopifyWebhookHmac(webhookBody, 'invalid'), false);

assert.strictEqual(validateShopifyImageUrl('https://cdn.shopify.com/s/files/1/product.jpg'), true);
assert.strictEqual(validateShopifyImageUrl('https://images.shopifycdn.com/product.webp'), true);
assert.strictEqual(validateShopifyImageUrl('http://cdn.shopify.com/s/files/1/product.jpg'), false);
assert.strictEqual(validateShopifyImageUrl('https://user:pass@cdn.shopify.com/product.jpg'), false);
assert.strictEqual(validateShopifyImageUrl('https://cdn.shopify.com.evil.example/product.jpg'), false);
assert.strictEqual(validateShopifyImageUrl('https://shopifycdn.com/product.jpg'), false);
assert.strictEqual(validateShopifyImageUrl('https://127.0.0.1/product.jpg'), false);

const shop = 'demo-store.myshopify.com';
assert.equal(normalizeOriginHost('https://' + shop), shop);
for (const invalid of ['null', 'http://' + shop, 'https://' + shop + ':8443', 'https://user@' + shop, 'https://' + shop + '/x']) {
  assert.equal(normalizeOriginHost(invalid), null);
}
const signProxy = (query: string, message: string) =>
  query + '&signature=' + crypto.createHmac('sha256', process.env.SHOPIFY_API_SECRET!).update(message).digest('hex');
const canonical = 'shop=' + shop + '&timestamp=' + appProxyTimestamp;
const suffix = 'shop=' + shop + 'timestamp=' + appProxyTimestamp;
assert.ok(verifyShopifyAppProxyQuery(signProxy(canonical + '&extra=A+B&product_id=17&extra=c%26d', 'extra=A B,c&dproduct_id=17' + suffix)));
assert.ok(!verifyShopifyAppProxyQuery(signProxy(canonical + '&product_id=17&productId=18', 'productId=18product_id=17' + suffix)));
assert.ok(!verifyShopifyAppProxyQuery(signProxy('shop=' + shop + '&timestamp=1', 'shop=' + shop + 'timestamp=1')));
const grant = {access_token:'fixture',refresh_token:'fixture',expires_in:3600,refresh_token_expires_in:7200};
for (const scope of ['read_products','write_app_proxy','read_products,write_app_proxy,read_customers']) {
  assert.throws(()=>parseShopifyOfflineTokens({...grant,scope}), /SHOPIFY_REQUIRED_SCOPES_MISSING/);
}
assert.equal(parseShopifyOfflineTokens({...grant,scope:'write_app_proxy,read_products'}).scopes,'read_products,write_app_proxy');

// Exercise the real signature, claim and lifecycle code against an in-memory client.
async function webhookLifecycle() {
  const events = new Map<string, Record<string,unknown>>();
  const installedAt = new Date(Date.now()-5000);
  let leases = 0, revoked = 0, locked = false;
  const tx = {
    $queryRaw: async () => {locked=true; return [{acquired:true}];},
    shopifyInstallation: {
      findUnique: async () => {assert.ok(locked); return {installedAt,status:'active',id:1,storefrontApiKeyId:12};},
      update: async () => ({id:1}),
    },
    shopifySyncRun: {updateMany:async()=>({count:0})},
    shopifyTokenLease: {deleteMany:async()=>{leases++;}},
    apiKey: {updateMany:async()=>{revoked++;}},
  };
  const handler=shopifyWebhookHandler({
    $transaction:async (fn:(client:typeof tx)=>Promise<unknown>)=>{locked=false;return fn(tx);},
    shopifyWebhookEvent:{
      findUnique:async ({where}:any)=>events.get(where.webhookId),
      create:async ({data}:any)=>events.set(data.webhookId,data),
      updateMany:async ({where,data}:any)=>{Object.assign(events.get(where.webhookId)!,data);return {count:1};},
    }
  } as unknown as PrismaClient);
  const send=async (topic:string, id:string, time?:string, valid=true)=>{
    const body=Buffer.from('{"customer":{"email":"private@fixture.invalid"}}');
    const headers={'x-shopify-shop-domain':shop,'x-shopify-webhook-id':id,'x-shopify-topic':topic,
      'x-shopify-triggered-at':time,'x-shopify-hmac-sha256':valid?crypto.createHmac('sha256',process.env.SHOPIFY_API_SECRET!).update(body).digest('base64'):'invalid'};
    const res={status:(status:number)=>({end:()=>status})};
    return handler({headers,body} as unknown as Request,res as unknown as Response,assert.fail);
  };
  for (const topic of ['customers/data_request','customers/redact']) {
    const id=crypto.randomUUID();
    assert.equal(await send(topic,id,undefined,false),401);
    assert.equal(await send(topic,id),200);
    assert.equal(await send(topic,id),200);
  }
  assert.equal(events.size,2);
  assert.ok(!JSON.stringify([...events.values()]).includes('private@fixture.invalid'));
  for (const topic of ['app/uninstalled','shop/redact']) {
    assert.equal(await send(topic,crypto.randomUUID()),400);
    assert.equal(await send(topic,crypto.randomUUID(),'invalid'),400);
    assert.equal(await send(topic,crypto.randomUUID(),new Date(+installedAt-1000).toISOString()),200);
  }
  assert.deepEqual([leases,revoked],[0,0]);
  const now=new Date().toISOString();
  for(let i=0;i<2;i++) assert.equal(await send('app/uninstalled','current',now),200);
  assert.deepEqual([leases,revoked],[1,1]);
}
async function deliveryReplay() {
  // A retry can follow a lost HTTP acknowledgement after the first commit.
  const proof = crypto.randomBytes(32).toString('hex');
  const hold = {id:'fixture', requestId:'request', status:'reserved', deliveryProof:proof,
    deliveryDue:new Date(Date.now()+300000),admittedAt:new Date(),draws:[],meteredUnitMinor:null,prepaidUnitMinor:null};
  let usage=0, audits=0;
  const tx = {
    $queryRaw: async()=>[{acquired:true}],
    usageReservation:{findFirst:async()=>hold,update:async({data}:{data:{status:string}})=>{hold.status=data.status;}},
    tryOnResult:{findFirst:async()=>({status:'generated',productId:'11'})},
    usage:{upsert:async()=>{usage++;}},
    usageDaily:{upsert:async()=>{}}, billingUsagePeriod:{upsert:async()=>{}},
    apiKey:{update:async()=>{}},
    securityAuditLog:{findFirst:async()=>null,create:async()=>{audits++;}},
  };
  const db = {$transaction:async(fn:(t:typeof tx)=>Promise<boolean>)=>fn(tx)} as unknown as PrismaClient;
  const receipt=(product:string,challenge=proof)=>confirmDelivery(db,1,2,42,challenge,id=>id===product);
  assert.equal(await receipt('11'),true);
  assert.equal(await receipt('11'),true);
  assert.equal(await receipt('12'),false);
  assert.equal(await receipt('11','invalid'),false);
  assert.deepEqual([usage,audits,hold.status],[1,1,'committed']);
}

webhookLifecycle().then(deliveryReplay).then(()=>console.log('Shopify foundation tests passed.'))
  .catch(error=>{console.error(error);process.exitCode=1;});
