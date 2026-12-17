const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const web = path.resolve(__dirname, '../apps/web');
const requireWeb = createRequire(path.join(web, 'package.json'));
const ts = requireWeb('typescript');

function loadModule(source, filename, globals = {}) {
  const { outputText, diagnostics } = ts.transpileModule(source, {
    fileName: filename, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  assert.equal(diagnostics.length, 0, diagnostics.map(d => d.messageText).join('\n'));
  const exports = {};
  vm.runInNewContext(outputText, { exports, Response, AbortSignal, console, require: requireWeb, ...globals }, { filename });
  return exports;
}

const helper = path.join(web, 'app/lib/storefront-install-snippets.ts');
const { buildStorefrontInstallSnippet: snippet, buildStorefrontTokenRouteExample: backend } = loadModule(readFileSync(helper, 'utf8'), helper);
const opts = {
  sdkUrl: 'https://platform.example/sdk.js',
  apiBaseUrl: 'https://api.example',
  productId: 'shirt-9',
};
const origin = 'https://shop.example';

function inlineScript(markup) {
  assert.equal((markup.match(/<script\b/gi) || []).length, 2);
  assert.equal((markup.match(/<\/script>/gi) || []).length, 2);
  return markup.match(/<script>([\s\S]+?)<\/script>/i)[1];
}

test('HTML copy safely round-trips catalog IDs and calls the same-origin token endpoint', async () => {
  const productId = 'sku"</ScRiPt><script>unexpected()</script>&\\\'\n\u2028end';
  const html = snippet('HTML', { ...opts, productId, sdkUrl: opts.sdkUrl + '?v=1&name="attr"' });
  assert.ok(html.includes('sdk.js?v=1&amp;name=&quot;attr&quot;'));
  assert.ok(html.indexOf('id="drapixai-container"') < html.indexOf('<script'));
  let init;
  let request;
  vm.runInNewContext(inlineScript(html), {
    AbortSignal,
    window: { DrapixAI: { init: async settings => { init = settings; } } },
    fetch: async (url, options) => { request = { url, options }; return Response.json({ token: 'fixture' }); },
  });
  assert.equal(init.productId, productId);
  assert.equal(init.containerId, 'drapixai-container');
  assert.equal(init.garmentType, 'upper');
  assert.equal(await init.tokenProvider(productId), 'fixture');
  assert.equal(request.url, '/api/drapixai-token');
  assert.ok(request.options.signal instanceof AbortSignal);
  assert.equal(request.options.mode, 'same-origin');
  assert.equal(request.options.method, 'POST');
  assert.equal(JSON.parse(request.options.body).productId, productId);
});

test('WooCommerce initializes using the page product and the site-generated REST URL', async () => {
  const html = snippet('WooCommerce', opts);
  assert.ok(html.includes("add_shortcode('drapixai_tryon'"));
  assert.ok(html.includes('wc_get_product(get_queried_object_id())'));
  assert.ok(html.includes('esc_attr((string) $product->get_id())'));
  assert.ok(html.includes("rest_url('drapixai/v1/token')"));
  const slot = { id: 'drapixai-container', dataset: { productId: '42', tokenUrl: '/shop/?rest_route=/drapixai/v1/token' } };
  let init;
  let requested;
  vm.runInNewContext(inlineScript(html), {
    AbortSignal,
    document: { getElementById: () => slot }, window: { DrapixAI: { init: async settings => { init = settings; } } },
    fetch: async url => { requested = url; return Response.json({ error: 'unready' }, { status: 409 }); },
  });
  assert.equal(init.productId, '42');
  await assert.rejects(init.tokenProvider('42'), /Token unavailable/);
  assert.equal(requested, slot.dataset.tokenUrl);
  const server = backend(opts.apiBaseUrl, 'WooCommerce');
  assert.ok(server.includes("register_rest_route('drapixai/v1', '/token'"));
  assert.ok(server.includes("['channel' => 'web', 'productIds' => [$id]]"));
  assert.ok(server.includes("'Cache-Control' => 'private, no-store'"));
  assert.ok(server.includes("wp_remote_post('https://api.example/sdk/storefront-token'"));
});

test('React copy loads the hosted SDK once and only mounts the current product after client navigation', async () => {
  const scripts = [];
  const active = [];
  const mounts = [];
  const window = {};
  const document = {
    head: { appendChild: script => scripts.push(script) },
    createElement: () => ({ isConnected: false, remove() { this.isConnected = false; } }),
  };
  const hooks = {
    useRef: () => ({ current: { appendChild(node) { node.isConnected = true; } } }),
    useId: () => 'product-slot',
    useEffect: effect => active.push(effect()),
  };
  const source = snippet('React', opts);
  const module = loadModule(source, 'DrapixTryOn.jsx', {
    window, document, require: name => name === 'react' ? hooks : requireWeb(name),
  });
  module.default({ productId: 'older' });
  active[0]();
  module.default({ productId: 42 });
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].src, opts.sdkUrl);
  window.DrapixAI = { init: async settings => mounts.push(settings.productId) };
  scripts[0].onload();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(mounts, ['42']);
  active[1]();
});

const route = backend(opts.apiBaseUrl);
const env = { DRAPIXAI_SERVER_KEY: 'server-test-key', STOREFRONT_ORIGIN: origin };
function request(body, headers = {}, method = 'POST') {
  return new Request(origin + '/api/drapixai-token', {
    method, headers: { origin, 'content-type': 'application/json', ...headers },
    ...(method === 'GET' ? {} : { body }),
  });
}

test('server exchanges only the requested ID, sends the key upstream and returns only a token', async () => {
  let exchange;
  const { POST } = loadModule(route, 'route.js', {
    process: { env }, fetch: async (url, options) => {
      exchange = { url, options };
      return Response.json({ token: 'short-lived', tokenType: 'Bearer', expiresInSeconds: 300, productIds: ['42'], channel: 'web' });
    },
  });
  const response = await POST(request('{"productId":"42","channel":"mobile","productIds":["xyz"]}'));
  assert.equal(exchange.url, opts.apiBaseUrl + '/sdk/storefront-token');
  assert.equal(exchange.options.headers.Authorization, 'Bearer ' + env.DRAPIXAI_SERVER_KEY);
  assert.equal(exchange.options.redirect, 'error');
  assert.deepEqual(JSON.parse(exchange.options.body), { channel: 'web', productIds: ['42'] });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await response.json(), { token: 'short-lived' });
  for (const platform of ['HTML', 'React', 'WooCommerce']) assert.ok(!snippet(platform, opts).includes('DRAPIXAI_SERVER_KEY'));
});

test('server denies invalid origins, content, IDs and missing configuration before exchange', async () => {
  let count = 0;
  const opts = { process: { env: { ...env } }, fetch: async () => { count++; throw new Error('unexpected request'); } };
  const { POST } = loadModule(route, 'route.js', opts);
  for (const [req, status] of [
    [request('{}', { origin: 'https://elsewhere.example' }), 403],
    [new Request(origin + '/api/drapixai-token', { method: 'POST' }), 403],
    [request('{}', { 'content-type': 'text/plain' }), 415],
    [request('bad json'), 400], [request('{"productId":3}'), 400],
    [request('{"productId":"  "}'), 400], [request(JSON.stringify({ productId: 'a'.repeat(161) })), 400],
    [request(null, {}, 'GET'), 405],
  ]) assert.equal((await POST(req)).status, status);
  delete opts.process.env.DRAPIXAI_SERVER_KEY;
  assert.equal((await POST(request('{"productId":"abc"}'))).status, 503);
  Object.assign(opts.process.env, env, { STOREFRONT_ORIGIN: 'null' });
  assert.equal((await POST(request('{"productId":"abc"}', { origin: 'null' }))).status, 503);
  assert.equal(count, 0);
});

test('unready products, unavailable API and malformed replies never issue shopper credentials', async () => {
  for (const [upstream, status] of [
    [() => Response.json({ error: 'PRODUCT_NOT_DRAPIXAI_READY' }, { status: 409 }), 409],
    [() => Response.json({ error: 'private-detail' }, { status: 401 }), 503],
    [() => new Response('invalid'), 503],
    [() => Response.json({ token: false }), 503],
    [() => { throw new Error('private-detail'); }, 503],
  ]) {
    const { POST } = loadModule(route, 'route.js', { process: { env }, fetch: upstream });
    const response = await POST(request('{"productId":"42"}'));
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: 'Try-on unavailable' });
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
});
