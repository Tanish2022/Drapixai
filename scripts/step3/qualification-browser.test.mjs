// Optional browser contract, run separately on the local Playwright host.
// Intercept every request. Only the fixture's HTTP client can open a socket.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { local } from './qualification.test.mjs';
import { checkReceipt } from './staging.mjs';
import { profile, sha } from './core.mjs';

test('real browser SDK, loopback operator handler, delivery proof and direct API have exact parity',async t=>{
  const {send,session,opts,person,garment,row,jobs}=await local(t);
  const require=createRequire(import.meta.url);
  const {chromium}=require(process.env.DRAPIXAI_PLAYWRIGHT_MODULE || 'playwright');
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']});
  t.after(()=>browser.close());
  const page=await browser.newPage({serviceWorkers:'block'});
  page.setDefaultTimeout(8000);
  const api='https://api.fixture.invalid', host='https://store.fixture.invalid/';
  const challenge=sha('browser fixture');
  const auth=await send('/sdk/storefront-token',opts.keys.standard,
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
  await page.evaluate(async ({api,token})=>{
    await window.DrapixAI.init({containerId:'demo',baseUrl:api,storefrontToken:token,
      productId:'tee',garmentType:'upper',enableDownload:false});
  },{api,token:auth.json().token});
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
    profile:profile('tops','standard',parseInt(row.case_hash.slice(0,8),16))};
  const a=checkReceipt(result,{...input,challenge},'sdk',opts.plan);
  const b=checkReceipt(direct,{...input,challenge:client.challenge},'direct',opts.plan);
  assert.equal(a.rgbSha256,b.rgbSha256);
  assert.deepEqual(result.bytes,direct.bytes);
  assert.equal(jobs.length,2);
});
