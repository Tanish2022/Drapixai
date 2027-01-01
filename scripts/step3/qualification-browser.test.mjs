// Optional browser contract, run separately on the local Playwright host.
// Intercept every request. Only the fixture's HTTP client can open a socket.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { local } from './qualification.test.mjs';
import { checkReceipt, sdkGarmentOptions } from './staging.mjs';
import { profile, sha } from './core.mjs';

async function openPage(t) {
  const require=createRequire(import.meta.url);
  const {chromium}=require(process.env.DRAPIXAI_PLAYWRIGHT_MODULE || 'playwright');
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']});
  t.after(()=>browser.close());
  const page=await browser.newPage({serviceWorkers:'block'});
  page.setDefaultTimeout(8000);
  return page;
}

test('public SDK refuses catalog-only items and draped garments before mounting or uploading', async t=>{
  const page=await openPage(t);
  const seen=[];
  await page.route('**/*',route=>{
    if(route.request().url()==='https://store.fixture.invalid/')
      return route.fulfill({contentType:'text/html',body:'<div id="demo"></div>'});
    seen.push(new URL(route.request().url()).pathname);
    return route.fulfill({json:{valid:true,subscriptionQuality:'standard'},headers:{'access-control-allow-origin':'*'}});
  });
  await page.goto('https://store.fixture.invalid/');
  await page.addScriptTag({path:join(dirname(fileURLToPath(import.meta.url)),'../../apps/web/public/sdk.js')});
  const init=options=>page.evaluate(async options=>{
    try {
      await window.DrapixAI.init({containerId:'demo',baseUrl:'https://api.fixture.invalid',
        storefrontToken:'dpxsf_'+ 'x'.repeat(64), productId:'sku-01',...options});
      return 'mounted';
    } catch(error) { return error.message; }
  },options);
  for(const [type,error] of [['lower','LOWER_BODY_NOT_ENABLED'],['one-piece','ONE_PIECE_NOT_ENABLED']])
    assert.equal(await init({garmentType:type}),error);
  for(const value of ['saree','sari','dupatta','shawl','multi-wrap','multi_wrap','draped']) {
    assert.equal(await init({garmentType:value}),'UNSUPPORTED_GARMENT_TYPE');
    assert.equal(await init({...sdkGarmentOptions('one-piece'),garmentCategory:value}),'GARMENT_CATEGORY_UNSUPPORTED');
    assert.equal(await init({...sdkGarmentOptions('one-piece'),productId:'sku-'+value}),'GARMENT_CATEGORY_UNSUPPORTED');
  }
  assert.deepEqual(seen,[]);
  // A generic subscription response from an older server must not grant a family.
  assert.equal(await init(sdkGarmentOptions('one-piece')),'ONE_PIECE_NOT_ENABLED');
  assert.equal(await init(sdkGarmentOptions('bottoms')),'LOWER_BODY_NOT_ENABLED');
  assert.deepEqual(seen,['/sdk/validate','/sdk/validate']);
  assert.equal(await page.locator('[data-drapix-launcher]').count(),0);
});

for(const [family,mode] of [['tops','standard'],['bottoms','standard'],['one-piece','standard'],['one-piece','hd']])
test(family+' '+mode+' browser SDK, operator delivery proof and direct API have exact parity',async t=>{
  const {send,session,opts,person,garment,row,jobs}=await local(t,family,mode);
  const page=await openPage(t);
  const api='https://api.fixture.invalid', host='https://store.fixture.invalid/';
  const challenge=sha('browser fixture');
  const auth=await send('/sdk/storefront-token',opts.keys[mode],
    {productIds:['tee'],channel:'web',qualificationNonce:challenge});
  let result;
  const seen=[];
  await page.route('**/*',async route=>{
    const req=route.request();
    if(req.url()===host) return route.fulfill({contentType:'text/html',body:'<div id="demo"></div>'});
    const {origin,pathname}=new URL(req.url());
    if(origin!==api || req.method()!=='POST') return route.abort();
    const headers=req.headers();
    const response=await send(pathname,headers.authorization.slice(7),req.postDataBuffer(),
      {'content-type':headers['content-type'],'x-drapixai-eligibility':headers['x-drapixai-eligibility'] || ''});
    seen.push(pathname);
    if(pathname==='/sdk/tryon') result=response;
    await route.fulfill({status:response.status,headers:{...Object.fromEntries(response.headers),
      'access-control-allow-origin':host.slice(0,-1)},body:response.bytes});
  });
  await page.goto(host);
  await page.addScriptTag({path:join(dirname(fileURLToPath(import.meta.url)),'../../apps/web/public/sdk.js')});
  await page.evaluate(async ({api,token,options})=>{
    await window.DrapixAI.init({containerId:'demo',baseUrl:api,storefrontToken:token,
      productId:'tee',...options,enableDownload:false});
  },{api,token:auth.json().token,options:sdkGarmentOptions(family)});
  await page.locator('#demo [data-drapix-launcher]').click();
  await page.locator('#drapix-person').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:person});
  await page.locator('#drapix-consent').check();
  const [delivery]=await Promise.all([page.waitForResponse(r=>r.url()===api+'/sdk/delivery'),
    page.locator('#drapix-run').click()]);
  assert.equal(delivery.status(),204);
  await page.locator('#drapix-result').waitFor({state:'visible'});
  assert.deepEqual(seen,['/sdk/validate','/sdk/queue','/sdk/tryon','/sdk/delivery']);
  const client=await session(false), direct=await client.submit();
  const input={person,garment,caseHash:row.case_hash,photoType:row.photo_type,
    profile:profile(family,mode,parseInt(row.case_hash.slice(0,8),16))};
  const a=checkReceipt(result,{...input,challenge},'sdk',opts.plan);
  const b=checkReceipt(direct,{...input,challenge:client.challenge},'direct',opts.plan);
  assert.equal(a.rgbSha256,b.rgbSha256);
  assert.deepEqual(result.bytes,direct.bytes);
  assert.equal(jobs.length,2);
});
