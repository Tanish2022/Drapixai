// Real installer, React client, server route, mobile storefront and browser SDK.
// Provider requests are intercepted locally. No network requests to DrapixAI or the GPU.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const ts = require('../apps/web/node_modules/typescript');
const { chromium } = require(process.env.DRAPIXAI_PLAYWRIGHT_MODULE || 'playwright');
const dir = mkdtempSync('runtime/launch-evidence/storefront-');
const file = p => path.resolve(dir,p);
mkdirSync(file('app'));
writeFileSync(file('package.json'),JSON.stringify({type:'module',dependencies:{next:'16'}}));
writeFileSync(file('app/page.jsx'), `'use client';
// drapixai:import
export default function Product({ product }) {
  return <section>
    <button>Add to cart</button>
    {/* drapixai:try-on */}
  </section>;
}`);
const install = ['packages/storefront-installer/cli.mjs','--project',dir,'--page','app/page.jsx','--product-field','product.id','--apply','--json'];
execFileSync(process.execPath,install);
execFileSync(process.execPath,install);
const { POST } = await import(pathToFileURL(file('app/api/drapixai-token/route.js')));
const modules = {
  react:'react/cjs/react.production.js', 'react-dom':'react-dom/cjs/react-dom.production.js',
  scheduler:'scheduler/cjs/scheduler.production.js', client:'react-dom/cjs/react-dom-client.production.js',
};
let bundle = 'const exportsByName={};function require(name){return exportsByName[name]}\n';
function add(name,src) {
  bundle += '(function(exports){'+src+'\n})(exportsByName['+JSON.stringify(name)+']={});\n';
}
for (const [name,src] of Object.entries(modules)) add(name,readFileSync('apps/web/node_modules/'+src,'utf8'));
for (const [name,src] of [['./_drapixai/DrapixTryOn','app/_drapixai/DrapixTryOn.jsx'],['page','app/page.jsx']]) {
  add(name,ts.transpileModule('import React from "react";\n'+readFileSync(file(src),'utf8'),{
    compilerOptions:{jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,esModuleInterop:true,target:ts.ScriptTarget.ES2022},
    fileName:src,
  }).outputText);
}
bundle += 'require("client").createRoot(document.querySelector("main")).render(require("react").createElement(require("page").default,{product:{id:"shirt-42"}}));';
const key = randomBytes(32).toString('hex');
const token = randomBytes(32).toString('hex');
const nonce = randomBytes(32).toString('hex');
const sha = b => createHash('sha256').update(b).digest('hex');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jC1kAAAAASUVORK5CYII=','base64');
process.env.DRAPIXAI_SERVER_KEY = key;
let exchanges = 0;
globalThis.fetch = async (url,init) => {
  assert.equal(url,'https://api.drapixai.com/sdk/storefront-token');
  assert.equal(init.headers.Authorization,'Bearer '+key);
  assert.deepEqual(JSON.parse(init.body),{channel:'web',productIds:['shirt-42']});
  exchanges++;
  return Response.json({token, privateField:key});
};
const server = createServer(async (req,res) => {
  if(req.url === '/api/drapixai-token') {
    const reply = await POST(new Request(origin+req.url,{method:'POST',headers:req.headers,body:req,duplex:'half'}));
    res.writeHead(reply.status, Object.fromEntries(reply.headers));
    return res.end(await reply.text());
  }
  if(req.url === '/mobile/try-on-token') return res.end(JSON.stringify({token}));
  if(req.url === '/try-on.js') {
    res.setHeader('content-type','text/javascript');
    return res.end(readFileSync('examples/mobile-storefront/try-on.js'));
  }
  res.setHeader('content-type','text/html');
  res.end(req.url === '/mobile' ? readFileSync('examples/mobile-storefront/index.html') : '<!doctype html><main></main>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin = process.env.STOREFRONT_ORIGIN = 'http://127.0.0.1:'+server.address().port;
let browser;
try {
  browser = await chromium.launch({channel:'chrome',headless:true,args:process.env.DRAPIXAI_CPU_ONLY==='1'?['--disable-gpu']:[]});
  for (const mobile of [false,true]) {
    const page = await browser.newPage(mobile ? {viewport:{width:390,height:844},isMobile:true,hasTouch:true} : {});
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    let uploads=0, receipts=0, polls=0, nonceAtQueue;
    await page.route('**/*',async route=>{
      const r = route.request(), u = new URL(r.url());
      if (u.origin === origin) return route.continue();
      if (u.href === 'https://drapixai.com/sdk.js') return route.fulfill({path:'apps/web/public/sdk.js',contentType:'text/javascript'});
      if(u.origin !== 'https://api.drapixai.com') return route.abort();
      const headers={'Access-Control-Allow-Origin':origin, 'Access-Control-Allow-Headers':'authorization,content-type,x-drapixai-app-id,x-drapixai-eligibility',
        'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Expose-Headers':'x-drapixai-delivery-nonce,x-drapixai-tryon-result-id'};
      if(r.method()==='OPTIONS') return route.fulfill({headers,status:204});
      if(r.headers().authorization!=='Bearer '+token || (mobile && r.headers()['x-drapixai-app-id']!=='com.example.store')) {
        errors.push('credential binding'); return route.abort();
      }
      if(u.pathname==='/sdk/validate') return route.fulfill({headers,json:{valid:true,queueEnabled:true}});
      if(u.pathname==='/sdk/queue'){
        const msg=r.postDataJSON();
        if(Object.keys(msg).sort().join(',')!=='productId,queueNonce' || (polls && nonceAtQueue!==msg.queueNonce)) errors.push('queue');
        nonceAtQueue=msg.queueNonce;
        polls++;
        return route.fulfill({headers,json:{position:3-polls,ready:polls===2,estimateSeconds:3}});
      }
      if(u.pathname==='/sdk/tryon') {
        if(r.headers()['x-drapixai-eligibility']!=='adult') errors.push('missing declaration');
        if(polls!==2 || !r.postDataBuffer().includes(nonceAtQueue)) errors.push('premature photo upload');
        uploads++;
        return route.fulfill({headers:{...headers,'x-drapixai-delivery-nonce':nonce,'x-drapixai-tryon-result-id':'42'},contentType:'image/png',body:png});
      }
      if(u.pathname==='/sdk/delivery') {
        if(r.postDataJSON().proof!==sha(nonce+':'+sha(png)) || r.postDataJSON().resultId!==42) errors.push('receipt');
        receipts++; return route.fulfill({headers,status:204});
      }
      return route.abort();
    });
    await page.goto(origin+(mobile?'/mobile':'/'));
    if(!mobile) await page.addScriptTag({content:bundle});
    try {
      await page.getByRole('button',{name:'Try On',exact:true}).click();
      await page.getByLabel('Choose your photo').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:png});
      await page.locator('#drapix-consent').check();
      await page.getByRole('button',{name:'Generate try-on'}).click();
      await page.getByText('Your DrapixAI try-on is ready.').waitFor();
      for(let i=0;!receipts && i<30;i++) await page.waitForTimeout(100);
      assert.equal(receipts,1); assert.equal(uploads,1);
      assert.equal((await page.content()).includes(key),false);
      await page.getByRole('button',{name:'Close DrapixAI try-on'}).click();
      if(!mobile) assert.ok(exchanges >= 2);
      console.log('PASS '+(mobile?'in-app mobile view':'custom storefront installer and server token route')+' through image delivery');
    } catch (error) {
      console.error({ polls, uploads, receipts, status: await page.getByRole('status').allTextContents() });
      throw error;
    } finally { assert.deepEqual(errors,[]); await page.close(); }
  }
} finally { await browser?.close(); server.closeAllConnections(); server.close(); }
