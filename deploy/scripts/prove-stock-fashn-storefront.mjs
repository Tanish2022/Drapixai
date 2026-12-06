// A private merchant product page using the installed SDK's product-scoped token flow.
import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import { createServer } from 'node:http';
import { createServer as createTlsServer, request as httpsRequest } from 'node:https';
import { readFile, mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const usage = `Usage: node deploy/scripts/prove-stock-fashn-storefront.mjs --submit <protected-operator-directory>
The directory must contain the isolated proof files ca.crt, public.crt, private.key, merchant.key.
Start the private API and web tunnels on loopback ports 18400 and 18300 first.
The default origin is https://merchant.test and the browser fixture listens on 127.0.0.1:18410.
Alternatively use --submit with individually configured file paths. Environment:
  STOREFRONT_ORIGIN             Isolated fixture's genuinely verified https://merchant.test origin
  DRAPIXAI_QA_API_ORIGIN        https://merchant.test:18400 (private Node API, via loopback tunnel)
  DRAPIXAI_QA_WEB_ORIGIN        https://merchant.test:18300 (private site serving /sdk.js, via loopback tunnel)
  DRAPIXAI_QA_SERVER_KEY_FILE   Protected file with the internal merchant server key
    OR DRAPIXAI_QA_TOKEN_FILE   Protected file with its fresh product-scoped web token
  DRAPIXAI_BROWSER_MODULES      Directory containing Playwright (otherwise local or bundled runtime)
  DRAPIXAI_QA_TLS_CERT_FILE     Isolated merchant.test leaf certificate (PEM)
  DRAPIXAI_QA_TLS_CA_FILE       Private proof CA certificate (PEM)
Optional: DRAPIXAI_QA_LISTEN_PORT (defaults to 18410). Supply DRAPIXAI_QA_TLS_KEY_FILE
when serving HTTPS directly, otherwise point the proof stack's TLS
reverse proxy to the loopback listener, preserving Host. Browser resolves only merchant.test
to loopback; run on the same machine as the fixture's port publication or SSH tunnel.
Uses DRX-QA-TEAL-01 and the synthetic wearer and catalog from the checked inputs.json.
--submit submits one real, consented private test and can use one unit of test quota.`;

class ProofError extends Error {}
function check(condition, reason) {
  if (!condition) throw new ProofError(reason);
}
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const revision = '7720683168567eb5a2a4c67f15116c6e29c83ded';
const cacheVersion = 'fashn-v15-stock-upper-v1-1024x1365';
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function origin(name, expectedPort) {
  const value = process.env[name] || 'https://merchant.test' + (expectedPort ? ':' + expectedPort : '');
  let url;
  try { url = new URL(value); } catch {}
  check(url && url.origin === value && !url.username && !url.password && url.hostname === 'merchant.test'
    && url.protocol === 'https:' && url.port === expectedPort,
  'INVALID_' + name);
  return url;
}

// This fixed page mirrors packages/storefront-installer/templates/DrapixTryOn.jsx.
// Browser receives a short-lived token only. All displayed content is built as DOM text.
function initPrivateProduct(config) {
  document.getElementById('product').textContent = config.productId;
  window.DrapixAI.init({
    containerId: 'try-on', productId: config.productId, baseUrl: config.apiOrigin,
    quality: 'standard', garmentType: 'upper', enableDownload: true,
    onError: event => {
      if (['VALIDATION_TIMEOUT', 'TRY_ON_TIMEOUT'].includes(event.message)) document.body.dataset.sdkTimeout = event.message;
    },
    tokenProvider: async id => {
      const response = await fetch('token', {
        method: 'POST', mode: 'same-origin', credentials: 'same-origin', cache: 'no-store',
        redirect: 'error', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId: id }),
      });
      if (!response.ok) throw new Error('TOKEN_UNAVAILABLE');
      return (await response.json()).token;
    },
  }).catch(() => { document.getElementById('status').textContent = 'Try-on unavailable'; });
}

function respond(res, status, type, data, headers = {}) {
  res.writeHead(status, {
    'Content-Type': type, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'origin',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    ...headers,
  }).end(data);
}

function errorCode(body, fallback) {
  return typeof body?.error === 'string' && /^[A-Z][A-Z0-9_]{1,79}$/.test(body.error)
    ? body.error : fallback;
}

function readFixtureImage(bytes) {
  check(bytes.length >= 12, 'INVALID_FIXTURE_IMAGE');
  if (bytes.subarray(0, 8).equals(pngSignature)) return 'image/png';
  if (bytes.readUInt16BE(0) === 0xffd8) return 'image/jpeg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  throw new ProofError('UNSUPPORTED_FIXTURE_IMAGE');
}

function exchangeToken(api, ca, credential, productId) {
  // Reach the isolated ingress through its local port while authenticating its real TLS name.
  return new Promise((resolve, reject) => {
    const request = httpsRequest({
      hostname: '127.0.0.1', port: Number(api.port), servername: api.hostname, ca,
      method: 'POST', path: '/sdk/storefront-token', signal: AbortSignal.timeout(8000),
      headers: { Host: api.host, Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' },
    }, response => {
      let size = 0;
      const chunks = [];
      response.on('data', chunk => {
        size += chunk.length;
        if (size > 16384) return response.destroy(new ProofError('TOKEN_RESPONSE_TOO_LARGE'));
        chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        let body;
        try { body = JSON.parse(Buffer.concat(chunks)); } catch { body = {}; }
        resolve({ status: response.statusCode, body });
      });
    });
    request.on('error', reject);
    request.end(JSON.stringify({ channel: 'web', productIds: [productId] }));
  });
}

async function prove() {
  const shop = origin('STOREFRONT_ORIGIN', '');
  const api = origin('DRAPIXAI_QA_API_ORIGIN', '18400');
  const web = origin('DRAPIXAI_QA_WEB_ORIGIN', '18300');
  const port = Number(process.env.DRAPIXAI_QA_LISTEN_PORT || (shop.protocol === 'http:' ? shop.port : 18410));
  check(Number.isInteger(port) && port >= 1024 && port <= 65535, 'INVALID_LOOPBACK_PORT');
  const productId = 'DRX-QA-TEAL-01';
  const edge = await readFile(path.join(root, 'deploy/staging/docker-compose.fashn-upper-edge.yml'), 'utf8');
  const expectedProfile = edge.match(/^\s*DRAPIXAI_EXPECTED_STOCK_FASHN_PROFILE_SHA256:\s*([0-9a-f]{64})\s*$/m)?.[1];
  check(expectedProfile, 'MISSING_REVIEWED_PROFILE_PIN');
  const operatorDir = process.argv[3] && path.resolve(process.argv[3]);
  const operatorFile = name => operatorDir && path.join(operatorDir, name);
  const tokenFile = process.env.DRAPIXAI_QA_TOKEN_FILE;
  const keyFile = process.env.DRAPIXAI_QA_SERVER_KEY_FILE || (!tokenFile && operatorFile('merchant.key'));
  check(Boolean(keyFile) !== Boolean(tokenFile), 'SUPPLY_ONE_PROTECTED_CREDENTIAL_FILE');
  const credential = (await readFile(keyFile || tokenFile, 'utf8')).trim();
  check(credential && !/\s/.test(credential), 'INVALID_CREDENTIAL_FILE');
  const evidenceRoot = path.join(root, 'runtime/private-fashn-stock-staging');
  const fixtures = path.join(evidenceRoot, 'teal-poplin-01');
  const [person, garment, manifest, leafPem, caPem] = await Promise.all([
    readFile(path.join(fixtures, 'wearer.png')), readFile(path.join(fixtures, 'garment.png')),
    readFile(path.join(fixtures, 'inputs.json'), 'utf8').then(JSON.parse),
    readFile(process.env.DRAPIXAI_QA_TLS_CERT_FILE || operatorFile('public.crt')),
    readFile(process.env.DRAPIXAI_QA_TLS_CA_FILE || operatorFile('ca.crt')),
  ]);
  check(manifest.sku === productId && manifest.use_for_training === false &&
    manifest.merchant_or_public_approval === false && manifest.wearer.sha256 === hash(person)
    && manifest.garment.sha256 === hash(garment), 'PRIVATE_TEST_INPUT_MISMATCH');
  const leaf = new X509Certificate(leafPem);
  const ca = new X509Certificate(caPem);
  const now = Date.now();
  check(ca.ca && !leaf.ca && leaf.checkHost(shop.hostname) && leaf.checkIssued(ca) && leaf.verify(ca.publicKey)
    && [leaf, ca].every(cert => Date.parse(cert.validFrom) <= now && now < Date.parse(cert.validTo)),
  'INVALID_PRIVATE_MERCHANT_CERTIFICATE');
  const spki = createHash('sha256').update(leaf.publicKey.export({ format: 'der', type: 'spki' })).digest('base64');
  const tlsKeyFile = process.env.DRAPIXAI_QA_TLS_KEY_FILE || operatorFile('private.key');
  const tlsKey = tlsKeyFile && await readFile(tlsKeyFile);
  const personType = readFixtureImage(person);
  const garmentType = readFixtureImage(garment);
  const runId = randomBytes(24).toString('hex');
  const basePath = '/private-proof/' + runId + '/';
  const require = createRequire(import.meta.url);
  const runtime = path.join(process.env.USERPROFILE || process.env.HOME || root,
    '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
  const { chromium } = require(require.resolve('playwright', { paths: [process.env.DRAPIXAI_BROWSER_MODULES, root, runtime].filter(Boolean) }));
  await mkdir(evidenceRoot, { recursive: true, mode: 0o700 });
  const evidenceDir = await mkdtemp(path.join(evidenceRoot, 'storefront-'));
  const record = data => writeFile(path.join(evidenceDir, 'receipt.json'), JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  let tokenIssueFailure;
  async function handle(req, res) {
    if (req.headers.host !== shop.host || !req.url.startsWith(basePath)) return respond(res, 404, 'text/plain', '');
    const target = req.url.slice(basePath.length);
    if (req.method === 'GET') {
      if (target === '') return respond(res, 200, 'text/html; charset=utf-8',
        '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="referrer" content="origin"><title>Private product try-on</title>' +
        '<main data-run="' + runId + '"><h1>Private staging product</h1><p id="product"></p><img src="garment" width="210" alt="Catalog garment">' +
        '<div id="try-on"></div><p id="status"></p></main><script src="' + web.origin + '/sdk.js"></script><script src="init.js"></script></html>',
        { 'Content-Security-Policy': [
          "default-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'",
          "script-src 'self' " + web.origin, "connect-src 'self' blob: " + api.origin,
          "style-src 'unsafe-inline'", "img-src 'self' data: blob: " + web.origin,
        ].join('; ') });
      if (target === 'garment') return respond(res, 200, garmentType, garment);
      if (target === 'init.js') return respond(res, 200, 'text/javascript',
        '(' + initPrivateProduct.toString() + ')(' + JSON.stringify({ productId, apiOrigin: api.origin }) + ')');
    }
    if (req.method !== 'POST' || target !== 'token' || req.headers.origin !== shop.origin) return respond(res, 403, 'text/plain', '');
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') return respond(res, 415, 'text/plain', '');
    let bytes = 0;
    const chunks = [];
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 4096) return respond(res, 413, 'text/plain', '');
      chunks.push(chunk);
    }
    let requested;
    try { requested = JSON.parse(Buffer.concat(chunks)).productId; } catch {}
    if (requested !== productId) return respond(res, 403, 'text/plain', '');
    // Same server-to-server contract as the official installer's templates/route.js.
    let token = credential;
    if (keyFile) {
      const { status, body } = await exchangeToken(api, caPem, credential, productId);
      if (status !== 200) {
        tokenIssueFailure = errorCode(body, 'TOKEN_EXCHANGE_HTTP_' + status);
        return respond(res, 403, 'application/json', '{}');
      }
      check(body.channel === 'web' && body.productIds?.length === 1 && body.productIds[0] === productId, 'TOKEN_SCOPE_MISMATCH');
      token = body.token;
    }
    check(typeof token === 'string' && token.startsWith('dpxsf_'), 'INVALID_STOREFRONT_CREDENTIAL');
    let scope;
    try { scope = JSON.parse(Buffer.from(token.slice(6).split('.')[1], 'base64url')); } catch {}
    // The real API checks the signature. Avoid handing the browser a token for any additional SKU.
    check(scope?.kind === 'generic-storefront' && scope.channel === 'web' && scope.allowedDomain === shop.hostname
      && scope.productIds?.length === 1 && scope.productIds[0] === productId && scope.exp > Date.now() / 1000,
    'TOKEN_SCOPE_OR_EXPIRATION_MISMATCH');
    return respond(res, 200, 'application/json', JSON.stringify({ token }));
  }
  const handler = (req, res) => handle(req, res).catch(error => {
    tokenIssueFailure = error instanceof ProofError ? error.message : 'TOKEN_SERVICE_UNAVAILABLE';
    if (!res.headersSent) respond(res, 503, 'application/json', '{}');
    else res.destroy();
  });
  const server = tlsKey ? createTlsServer({ key: tlsKey, cert: leafPem, minVersion: 'TLSv1.2' }, handler) : createServer(handler);
  let browser;
  let page;
  let stage = 'PRIVATE_STOREFRONT_UNAVAILABLE';
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    const browserEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(SystemRoot|WINDIR|ComSpec|Path|TEMP|TMP|LOCALAPPDATA|APPDATA|PROGRAMFILES(?:\(X86\))?|USERPROFILE|HOME|LANG|XDG_RUNTIME_DIR)$/i.test(key)));
    browser = await chromium.launch({ channel: 'chrome', headless: true, env: browserEnv, args: [
      '--no-proxy-server',
      '--host-resolver-rules=' + (tlsKey ? 'MAP merchant.test:443 127.0.0.1:' + port + ', ' : '')
        + 'MAP merchant.test 127.0.0.1',
      '--ignore-certificate-errors-spki-list=' + spki,
    ] });
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
    page = await context.newPage();
    const allowedOrigins = new Set([shop.origin, api.origin, web.origin]);
    await context.route(/^https?:/, route => allowedOrigins.has(new URL(route.request().url()).origin)
      ? route.continue() : route.abort('blockedbyclient'));
    const post = endpoint => response => response.url() === api.origin + endpoint && response.request().method() === 'POST';
    let validated;
    const validation = page.waitForResponse(post('/sdk/validate'), { timeout: 22000 })
      .then(response => { validated = response; }, () => {});
    await page.goto(shop.origin + basePath, { waitUntil: 'domcontentloaded', timeout: 15000 });
    check(await page.locator('main').getAttribute('data-run') === runId, 'PRIVATE_PRODUCT_PAGE_MISMATCH');
    await validation;
    check(validated, tokenIssueFailure || 'SDK_VALIDATION_UNAVAILABLE');
    const details = await validated.json();
    check(validated.ok() && details.valid === true, errorCode(details, 'SDK_VALIDATION_HTTP_' + validated.status()));
    check(details.domain === shop.hostname && details.quotaRemaining >= 1, 'VERIFIED_DOMAIN_OR_TEST_QUOTA_MISMATCH');
    stage = 'SDK_SUBMISSION_UNAVAILABLE';
    await page.locator('[data-drapix-launcher]').click();
    await page.locator('#drapix-person').setInputFiles({ name: 'qa-person.' + personType.split('/')[1], mimeType: personType, buffer: person });
    await page.locator('#drapix-consent').check();
    const [render] = await Promise.all([
      page.waitForResponse(post('/sdk/tryon'), { timeout: 24000 }),
      page.locator('#drapix-run').click(),
    ]);
    if (!render.ok()) {
      const failure = await render.json().catch(() => ({}));
      throw new ProofError(errorCode(failure, 'SDK_TRYON_HTTP_' + render.status()));
    }
    stage = 'STOREFRONT_DELIVERY_INCOMPLETE';
    const h = await render.allHeaders();
    const expected = {
      'x-drapixai-engine': 'fashn_vton_1_5', 'x-drapixai-model-category': 'tops',
      'x-drapixai-model-revision': revision, 'x-drapixai-model-adapter': 'none',
      'x-drapixai-stock-profile-sha256': expectedProfile, 'x-drapixai-quality-mode': 'standard',
      'x-drapixai-garment-cache-version': cacheVersion, 'x-drapixai-garment-source': 'cache', 'x-drapixai-candidate-count': '1',
    };
    check(Object.entries(expected).every(([k, value]) => h[k] === value), 'STOCK_MODEL_OR_SETTINGS_MISMATCH');
    const confidence = h['x-drapixai-confidence-badge'];
    check(['Excellent', 'Review'].includes(confidence), 'MISSING_OR_WITHHELD_QUALITY_DECISION');
    const resultId = h['x-drapixai-tryon-result-id'];
    check(resultId && /^[a-zA-Z0-9_-]{1,128}$/.test(resultId), 'MISSING_STOREFRONT_RESULT_ID');
    check(h['content-type']?.split(';')[0] === 'image/png', 'UNEXPECTED_MEDIA_TYPE');
    const output = await render.body();
    check(output.length > 24 && output.subarray(0, 8).equals(pngSignature), 'INVALID_PNG');
    const img = page.locator('#drapix-result');
    await img.waitFor({ state: 'visible', timeout: 10000 });
    const shown = await img.evaluate(async element => {
      await element.decode();
      if (!element.src.startsWith('blob:')) return null;
      const bytes = await (await fetch(element.src)).arrayBuffer();
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      return { width: element.naturalWidth, height: element.naturalHeight, sha256: Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') };
    });
    check(shown?.width === 1024 && shown.height === 1365 && shown.sha256 === hash(output), 'DISPLAYED_RESULT_MISMATCH');
    await img.scrollIntoViewIfNeeded();
    const screenshot = await page.screenshot({ animations: 'disabled' });
    await writeFile(path.join(evidenceDir, 'try-on.png'), output, { mode: 0o600 });
    await writeFile(path.join(evidenceDir, 'storefront.png'), screenshot, { mode: 0o600 });
    await record({ status: 'displayed', at: new Date().toISOString(), productId, confirmedOrigin: shop.origin, resultId,
      modelHeaders: Object.fromEntries(Object.keys(expected).map(key => [key, h[key]])), confidence,
      consentSubmitted: true, inputSha256: { wearer: hash(person), catalogDisplay: hash(garment) }, displayed: shown });
    console.log('Private storefront proof saved: ' + evidenceDir);
  } catch (error) {
    const deadline = page && await page.evaluate(() => document.body?.dataset.sdkTimeout).catch(() => null);
    const reason = ['TRY_ON_TIMEOUT', 'VALIDATION_TIMEOUT'].includes(deadline) ? deadline
      : error instanceof ProofError ? error.message : tokenIssueFailure || stage;
    await Promise.all(['try-on.png', 'storefront.png'].map(file => rm(path.join(evidenceDir, file), { force: true })));
    await record({ status: 'withheld', reason });
    console.error('Withheld: ' + reason + '. Receipt: ' + evidenceDir);
    process.exitCode = 1;
  } finally {
    await browser?.close();
    if (server.listening) {
      await new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      });
    }
  }
}

if ([3, 4].includes(process.argv.length) && process.argv[2] === '--submit') {
  prove().catch(error => {
    console.error(error instanceof ProofError ? error.message : 'Private proof prerequisites unavailable.');
    process.exitCode = 1;
  });
} else {
  console.log(usage);
  if (process.argv[2] !== '--help') process.exitCode = 2;
}
