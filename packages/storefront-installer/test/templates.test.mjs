import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as nextTurn } from 'node:timers/promises';
import test from 'node:test';
import vm from 'node:vm';

const readTemplate = file => readFileSync(new URL('../templates/' + file, import.meta.url), 'utf8');
const route = readTemplate('route.js');
const component = readTemplate('DrapixTryOn.jsx');
const shop = 'https://shop.example.invalid';
const api = 'https://api.drapixai.com';

function server(fetch, env = { DRAPIXAI_SERVER_KEY: 'fixture-key', STOREFRONT_ORIGIN: shop }) {
  const globals = { Response, URL, fetch, AbortSignal, TextDecoder, process: { env } };
  return vm.runInNewContext(route.replace('export async function POST', 'async function POST') + '\nPOST', globals);
}

function shopperRequest(body, headers = {}) {
  return new Request(shop + '/api/drapixai-token', {
    method: 'POST', headers: { origin: shop, 'content-type': 'application/json', ...headers }, body,
  });
}

test('only the merchant backend sees the key, and issues a token for the one requested product', async () => {
  let exchange;
  const post = server(async (url, options) => {
    exchange = { url, options };
    return Response.json({ token: 'short-lived-fixture', unrelated: 'private-upstream-field' });
  });
  const response = await post(shopperRequest(JSON.stringify({ productId: 'tee-45', channel: 'mobile', productIds: ['another'] })));
  assert.equal(exchange.url, api + '/sdk/storefront-token');
  assert.equal(exchange.options.headers.Authorization, 'Bearer fixture-key');
  assert.equal(exchange.options.redirect, 'error');
  assert.deepEqual(JSON.parse(exchange.options.body), { channel: 'web', productIds: ['tee-45'] });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await response.json(), { token: 'short-lived-fixture' });
  assert.doesNotMatch(component, /DRAPIXAI_SERVER_KEY/);
});

test('a missing configuration, mismatched origin, or invalid body never requests a token', async () => {
  let calls = 0;
  const fetch = () => { calls++; throw new Error('unexpected request'); };
  const post = server(fetch);
  const good = JSON.stringify({ productId: 'tee-45' });
  for (const [request, expected] of [
    [shopperRequest(good, { origin: 'https://different.example.invalid' }), 403],
    [shopperRequest(good, { 'content-type': 'text/plain' }), 415],
    [shopperRequest('{"productId":12}'), 400],
    [shopperRequest('{"productId":""}'), 400],
    [shopperRequest('bad JSON'), 400],
    [shopperRequest(JSON.stringify({ productId: 'a'.repeat(161) })), 400],
    [shopperRequest(' '.repeat(4200) + good), 413],
  ]) assert.equal((await post(request)).status, expected);
  for (const origin of [undefined, 'null', shop + '/checkout', shop + '/']) {
    assert.equal((await server(fetch, { DRAPIXAI_SERVER_KEY: 'fixture-key', STOREFRONT_ORIGIN: origin })(shopperRequest(good))).status, 503);
  }
  assert.equal((await server(fetch, { STOREFRONT_ORIGIN: shop })(shopperRequest(good))).status, 503);
  assert.equal(calls, 0);
});

test('an unavailable product or service does not yield a token or private failure details', async () => {
  for (const [fetch, status] of [
    [async () => Response.json({ error: 'private' }, {status: 409}), 409],
    [async () => Response.json({ error: 'private' }, {status: 401}), 503],
    [async () => Response.json({ token: '' }), 503],
    [async () => { throw new Error('upstream failure'); }, 503],
  ]) {
    const response = await server(fetch)(shopperRequest('{"productId":"tee-45"}'));
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: 'Try-on unavailable' });
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
});

function storefront(fetch) {
  const window = {};
  const scripts = [];
  const cleanups = [];
  const root = { appendChild(slot) { slot.isConnected = true; } };
  const document = {
    head: { appendChild(script) { scripts.push(script); } },
    createElement() { return { isConnected: false, remove() { this.isConnected = false; } }; },
  };
  const hooks = {
    createElement: () => null, useRef: () => ({ current: root }), useId: () => ':product-widget:',
    useEffect: effect => cleanups.push(effect()),
  };
  // Exercise the shipped component with only React's lifecycle and DOM adapted.
  const source = component.replace(/import (\{[^}]+\}) from 'react';/, 'const $1 = hooks;')
    .replace('export default function', 'function') + '\nDrapixTryOn';
  const render = vm.runInNewContext(source, { hooks, document, window, fetch, AbortController, console });
  return { window, render, scripts, cleanups };
}

test('client navigation cancels stale mounts, loads the official SDK once, and uses the current product', async () => {
  const requests = [];
  const view = storefront(async (url, options) => {
    requests.push({ url, options });
    return Response.json({ token: 'shopper-token' });
  });
  view.render({ productId: null });
  assert.equal(view.scripts.length, 0);
  view.render({ productId: 'previous' });
  view.cleanups[1]();
  view.render({ productId: 42, tokenPath: '/boutique/api/drapixai-token' });
  assert.equal(view.scripts.length, 1);
  assert.equal(view.scripts[0].src, 'https://drapixai.com/sdk.js');
  const launches = [];
  view.window.DrapixAI = { init: settings => launches.push(settings) };
  view.scripts[0].onload();
  await nextTurn();
  assert.equal(launches.length, 1);
  const settings = launches[0];
  assert.equal(settings.productId, '42');
  assert.equal(settings.baseUrl, api);
  assert.equal(settings.garmentType, 'upper');
  assert.equal(settings.quality, 'standard');
  assert.equal(await settings.tokenProvider(settings.productId), 'shopper-token');
  assert.equal(requests[0].url, '/boutique/api/drapixai-token');
  assert.equal(requests[0].options.method, 'POST');
  assert.equal(requests[0].options.mode, 'same-origin');
  assert.equal(requests[0].options.redirect, 'error');
  assert.deepEqual(JSON.parse(requests[0].options.body), { productId: '42' });
  view.cleanups[2]();
  assert.equal(requests[0].options.signal.aborted, true);
});
