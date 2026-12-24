const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require(require.resolve('playwright', {
  paths: [process.env.DRAPIXAI_BROWSER_MODULES || __dirname],
}));

const { createHash, randomBytes } = require('node:crypto');
const budget = 500;
const sha = data => createHash('sha256').update(data).digest('hex');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jC1kAAAAASUVORK5CYII=', 'base64');

async function checkTheme(browser) {
  const page = await browser.newPage();
  page.setDefaultTimeout(4500);
  const shop = 'https://demo-store.myshopify.com';
  const api = 'https://api.drapixai.com';
  const requests = [], validated = [], errors = [];
  const theme = path.join(__dirname,'../apps/shopify/extensions/drapixai-tryon/assets/drapixai-theme.js');
  let sdkLoads = 0;
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.href === shop+'/') return route.fulfill({contentType:'text/html',body:`
      <form action="/cart/add"><input name="id" value="999"><button type="submit">Other product</button></form>
      <section class="shopify-section">
        <form action="/cart/add"><input name="id" value="11"><button type="submit">Add</button></form>
        <div data-drapixai-shopify data-container-id="slot" data-product-id="1"
             data-api-base="${api}" data-variants="11,12,13,14,15" data-available-variants="11,13,14,15" hidden>
          <div id="slot"></div><p data-drapixai-status hidden></p>
        </div>
      </section>`});
    if (url.origin === shop && url.pathname === '/apps/drapixai') {
      const id = url.searchParams.get('product_id');
      requests.push(id);
      return route.fulfill({json:{token:'temporary-'+id,allowedOrigin:id==='14'?shop+'.invalid':shop,
        sdkUrl:'https://drapixai.com/sdk.js',baseUrl:id==='15'?api+'.invalid':api}});
    }
    if (url.href==='https://drapixai.com/sdk.js') {
      sdkLoads++;
      return route.fulfill({path:path.join(__dirname,'../apps/web/public/sdk.js'),contentType:'text/javascript'});
    }
    if (url.href === api+'/sdk/validate') {
      const headers={'Access-Control-Allow-Origin':shop,'Access-Control-Allow-Headers':'content-type,authorization'};
      if (req.method()==='OPTIONS') return route.fulfill({headers,status:204});
      validated.push(req.postDataJSON().productId);
      return route.fulfill({headers,json:{valid:true}});
    }
    if (url.href === api+'/sdk/tryon') {
      const headers={'Access-Control-Allow-Origin':shop,'Access-Control-Allow-Headers':'content-type,authorization,x-drapixai-eligibility'};
      if (req.method()==='OPTIONS') return route.fulfill({headers,status:204});
      assert.equal(req.headers().authorization,'Bearer temporary-13');
      return route.fulfill({headers,contentType:'image/png',body:png});
    }
    if (req.resourceType()!=='image') errors.push(url.origin);
    return route.abort();
  });
  await page.goto(shop);
  await page.addScriptTag({path:theme});
  await page.addScriptTag({path:theme});
  const button = page.locator('#slot button');
  const change = id => page.evaluate(value=>{
    const input=document.querySelector('section input');
    input.value=value;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  }, id);
  const editor = name => page.locator('section').dispatchEvent('shopify:section:'+name);
  await button.waitFor();
  await editor('load');
  await button.click();
  const dialog = page.getByRole('dialog',{name:'DrapixAI Virtual Try-On'});
  await dialog.waitFor();
  const close = dialog.getByRole('button',{name:'Close DrapixAI try-on'});
  assert.ok(await close.evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Shift+Tab');
  assert.ok(await dialog.evaluate(el=>el.contains(document.activeElement)&&document.activeElement.id!=='drapix-close'));
  await page.keyboard.press('Tab');
  assert.ok(await close.evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.ok(await button.evaluate(el=>el===document.activeElement));
  await button.click();
  await change('12');
  await dialog.waitFor({state:'detached'});
  assert.equal(await button.count(),0);
  await change('13');
  await button.waitFor();
  assert.equal(await button.getAttribute('data-drapix-product-id'),'13');
  await page.evaluate(()=>{
    window.purchases=[];
    document.addEventListener('submit',event=>{
      event.preventDefault();
      window.purchases.push(event.target.elements.namedItem('id').value);
    });
  });
  await button.click();
  await page.getByLabel('Choose your photo').setInputFiles({name:'test.png',mimeType:'image/png',buffer:png});
  await page.locator('#drapix-consent').check();
  await dialog.getByRole('button',{name:'Generate try-on'}).click();
  await dialog.getByRole('button',{name:'Buy this item'}).click();
  assert.deepEqual(await page.evaluate(()=>window.purchases),['13']);
  await editor('unload');
  await dialog.waitFor({state:'detached'});
  assert.equal(await button.count(),0);
  await editor('load');
  await button.waitFor();
  for (const invalid of ['14','15']) {
    await change(invalid);
    await page.locator('[data-drapixai-status]').waitFor({state:'visible'});
    assert.equal(await button.count(),0);
  }
  assert.deepEqual(requests,['11','13','13','13','14','15']);
  assert.deepEqual(validated,['11','13','13']);
  assert.equal(sdkLoads,1);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS theme editor, variant IDs, unavailable variants, origin rejection, dialog keyboard and focus');
}

async function main() {
  let mode = 'ok';
  const proofs = [];
  const nonce = randomBytes(32).toString('hex');
  let uploads = 0;
  let redirects = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/sdk/delivery') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        proofs.push({ body: JSON.parse(body), auth: req.headers.authorization });
        res.writeHead(proofs.length === 1 ? 503 : 204);
        res.end();
      });
      return;
    }
    req.resume();
    if (req.url === '/') return res.end('<!doctype html><title>SDK test</title><main id="drapixai-container"></main>');
    if (req.url === '/redirect-target') { redirects++; return res.end(); }
    if (req.url === '/sdk/validate') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (mode === 'validate-stall') return void res.write('{');
      return res.end('{"valid":true}');
    }
    if (req.url !== '/sdk/tryon') { res.writeHead(404); return res.end(); }
    uploads++;
    if (mode === 'network-failure') return req.socket.destroy();
    if (mode === 'redirect') { res.writeHead(307, { Location: '/redirect-target' }); return res.end(); }
    if (mode === 'error-stall' || mode === 'oversized-error' || mode === 'malformed-error') {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      if (mode === 'error-stall') return void res.write('{');
      if (mode === 'oversized-error') { res.write(' '.repeat(65537)); return res.end('{}'); }
      return res.end('{');
    }
    res.writeHead(200, { 'Content-Type': 'image/png', 'x-drapixai-quality-score': '0.95', 'x-drapixai-tryon-result-id': '42', 'x-drapixai-delivery-nonce': nonce });
    if (mode === 'image-stall') return void res.write(png.subarray(0, 8));
    res.end(mode === 'invalid-image' ? Buffer.from('corrupt') : png);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
    await require('./test-sdk-export.cjs')(browser);
    await checkTheme(browser);
    const page = await browser.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.route('**/*', (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    await page.goto(base);
    await page.addScriptTag({ path: path.join(__dirname, '../apps/web/public/sdk.js') });
    const init = () => page.evaluate(async ({ baseUrl, timeoutMs }) => {
      try {
        await window.DrapixAI.init({ baseUrl, timeoutMs, productId: 'synthetic-product', tokenProvider: () => {
          if (!window.deferToken) return 'synthetic-short-lived-token';
          return new Promise((resolve) => { window.finishToken = resolve; });
        } });
        return 'ok';
      } catch (error) {
        return error.message;
      }
    }, { baseUrl: base, timeoutMs: budget });

    mode = 'validate-stall';
    assert.equal(await init(), 'VALIDATION_TIMEOUT');
    mode = 'ok';
    await page.evaluate(() => { window.deferToken = true; });
    assert.equal(await init(), 'VALIDATION_TIMEOUT');
    await page.evaluate(() => { window.deferToken = false; window.finishToken('late-synthetic-token'); });
    assert.equal(await init(), 'ok');
    assert.equal(await init(), 'ok');
    assert.equal(await page.locator('[data-drapix-launcher]').count(),1);
    assert.equal(await page.evaluate(async()=>{
      try { await window.DrapixAI.init({baseUrl:'https://user@api.drapixai.com'}); }
      catch (error) { return error.message; }
    }), 'INVALID_SERVICE_URL');

    const status = () => page.getByRole('status');
    const launcher = page.getByRole('button', { name: 'Try On', exact: true });
    const generate = page.getByRole('button', { name: 'Generate try-on' });
    const open = async () => {
      await launcher.click();
      await page.getByLabel('Choose your photo').setInputFiles({ name: 'synthetic.png', mimeType: 'image/png', buffer: png });
      await page.locator('#drapix-consent').check();
    };
    const waitStatus = async (expected) => {
      await status().filter({ hasText: expected }).waitFor({ timeout: 3000 });
      assert.equal(await generate.isEnabled(), true);
    };
    await open();
    for (const stalled of ['image-stall', 'error-stall']) {
      mode = stalled;
      await generate.click();
      await waitStatus('TRY_ON_TIMEOUT');
    }
    for (const [responseMode, message] of [
      ['oversized-error', 'SDK_RESPONSE_TOO_LARGE'], ['malformed-error', 'TRY_ON_FAILED'],
    ]) {
      mode = responseMode;
      await generate.click();
      await waitStatus(message);
    }
    mode = 'network-failure';
    await generate.click();
    await waitStatus('Failed to fetch');
    await delay(budget + 100);
    assert.deepEqual(pageErrors, []);

    mode = 'redirect';
    await generate.click();
    await waitStatus('Failed to fetch');
    assert.equal(redirects, 0);
    mode = 'invalid-image';
    await generate.click();
    await waitStatus(/decod|SDK_INVALID_IMAGE_RESPONSE/i);
    assert.equal(proofs.length, 0);
    const priorUploads = uploads;
    mode = 'ok';
    await generate.evaluate(button => {button.click();button.click();});
    await waitStatus('Your DrapixAI try-on is ready.');
    assert.equal(await page.evaluate(() => window.DrapixAI.lastResultMetadata.qualityScore), 0.95);

    for (let i = 0; i < 40 && proofs.length < 2; i++) await delay(100);
    const expected = { auth: 'Bearer synthetic-short-lived-token', body: { resultId: 42, proof: sha(nonce + ':' + sha(png)) } };
    assert.deepEqual(proofs, [expected, expected]);
    assert.equal(uploads, priorUploads + 1);
    console.log('PASS invalid image unbilled, decoded receipt retried without uploading twice');
    const close = page.getByRole('button', { name: 'Close DrapixAI try-on' });
    await close.click();
    await open();
    const before = uploads;
    await page.evaluate(() => { window.deferToken = true; window.finishToken = null; });
    await generate.click();
    await page.waitForFunction(() => !!window.finishToken);
    await waitStatus('TRY_ON_TIMEOUT');
    await page.evaluate(() => window.finishToken('late-synthetic-token'));
    assert.equal(uploads, before);

    await page.evaluate(() => { window.finishToken = null; });
    await generate.click();
    await page.waitForFunction(() => !!window.finishToken);
    await page.locator('#drapix-consent').uncheck();
    await page.evaluate(() => window.finishToken('late-synthetic-token'));
    await waitStatus('Consent withdrawn.');
    assert.equal(uploads, before);

    await page.locator('#drapix-consent').check();
    await page.evaluate(() => { window.finishToken = null; });
    await generate.click();
    await page.waitForFunction(() => !!window.finishToken);
    await close.click();
    await page.evaluate(() => window.finishToken('late-synthetic-token'));
    await delay(budget + 100);
    assert.equal(uploads, before);
    await page.evaluate(async () => {
      const options = {autoAttach:true, storefrontToken:'synthetic-short-lived-token',productSelector:'article[data-drapix-product-id]'};
      await window.DrapixAI.init(options);
      await window.DrapixAI.init(options);
      const card = document.createElement('article');
      card.dataset.drapixProductId='new-card';
      document.body.appendChild(card);
    });
    const dynamic = page.locator('article button');
    await dynamic.waitFor({timeout:3000});
    assert.equal(await dynamic.count(),1);
    await dynamic.click();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({state:'detached',timeout:3000});
    assert.ok(await dynamic.evaluate(el=>el===document.activeElement));
    assert.deepEqual(pageErrors, []);
    console.log('PASS browser startup, body deadlines, byte limits, failure/retry, redirects and consent/close races');
  } finally {
    try { await browser?.close(); } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
