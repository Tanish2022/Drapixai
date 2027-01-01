// Owned loopback Next production/browser fixture. All API replies are synthetic;
// no real account, email, payment, Shopify, image inference or public deployment.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {checkMerchantGuideLinks,merchantGuides} from './lib/merchant-guide-links.mjs';
const root=process.cwd(), web=path.join(root,'apps/web'), id=crypto.randomBytes(6).toString('hex');
const out = process.env.DRAPIXAI_ISOLATED_WEB_TEST === '1'
  ? fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'drapixai-web-'))
  : path.join(root,'runtime/launch-evidence',`website-experience-${id}`);
fs.mkdirSync(out,{recursive:true});
console.log('Browser report directory',out);
const require=createRequire(import.meta.url);
const playwrightModule=process.env.DRAPIXAI_PLAYWRIGHT_MODULE||'playwright';const {chromium}=require(playwrightModule);
const axe=fs.readFileSync(process.env.DRAPIXAI_AXE_PATH||path.join(root,'runtime/compliance-tools/node_modules/axe-core/axe.min.js'),'utf8');
const products = require('../apps/api/src/lib/public-plan-catalog.json');
const { starter, growth, trial, apiMetered } = products;
const {pilot,publicTrial,founders,topUp}=require('../apps/api/src/lib/launch-offers.json');
const terms=JSON.parse(fs.readFileSync(path.join(root,'apps/api/src/legal/terms-metadata.json')));
const report={passed:false,scope:'Owned local production Next/BFF and Chromium; synthetic API, no live provider/DB/GPU/rights/screen-reader certification',checks:[],accessibility:[],reflow:[],externalRequestsBlocked:[],errors:[],sourceSha256:{},tools:{node:process.version,playwright:require(playwrightModule+'/package.json').version,axe:(axe.match(/axe v([0-9.]+)/)||[])[1]||'see installed axe-core'}};
const before=new Map(['tsconfig.json','next-env.d.ts'].map(f=>[f,fs.readFileSync(path.join(web,f))]));let generated;
const env={};for(const name of ['SystemRoot','COMSPEC','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','PATHEXT','WINDIR','ProgramData','ProgramFiles','CommonProgramFiles','NUMBER_OF_PROCESSORS'])if(process.env[name])env[name]=process.env[name];
env.PATH=path.dirname(process.execPath)+path.delimiter+(process.env.PATH||process.env.Path||'');
for(const file of ['.env','.env.local','.env.production','.env.production.local']){const p=path.join(web,file);if(fs.existsSync(p))for(const [,key]of fs.readFileSync(p,'utf8').matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/gm))env[key]='';}
const reserve=net.createServer();await new Promise(r=>reserve.listen(0,'127.0.0.1',r));const port=reserve.address().port;await new Promise(r=>reserve.close(r));const origin=`http://127.0.0.1:${port}`;
const overrides=new Map();let loginStatus=200,loginError='INVALID_CREDENTIALS',termsDown=false,ready=true;
const summary={customerId:'DPX-17BEBB098A6D555F',email:'merchant@fixture.invalid',companyName:'Synthetic Merchant',planType:'trial',productPreparationEnabled:true,planAccessActive:true,planName:trial.name,rendersUsed:0,quota:trial.quota,quotaRemaining:trial.quota,trialDaysLeft:trial.days,storeConnected:false,storeVerified:false,uploadedGarmentCount:0,cacheReadyGarmentCount:0,discoveredProductCount:0,confirmedMatchCount:0,dailyUsage:[],recentRenders:[]};
const profile={...summary,mobileNumber:null,themePreference:'light',catalogSyncSource:'manual',storeVerificationMetaTag:'synthetic-verification-tag'};
let speedProbe = false;
const requests=[];
const api=http.createServer(async(req,res)=>{
  res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Access-Control-Allow-Headers','Content-Type,Authorization,X-DrapixAI-Eligibility');res.setHeader('Access-Control-Allow-Methods','GET,POST,DELETE,OPTIONS');
  if(req.method==='OPTIONS'){res.writeHead(204).end();return;}
  const pathname=new URL(req.url,'http://127.0.0.1').pathname;requests.push({method:req.method,path:pathname});
  const registration = [];
  const productRequest = req.method==='POST' && (pathname==='/sdk/garments' || pathname==='/sdk/garments/bulk' || pathname.startsWith('/sdk/matches/'));
  if (speedProbe) await delay(100);
  let size=0;for await(const chunk of req){if(pathname==='/auth/register'||productRequest)registration.push(chunk);size+=chunk.length;if(size>1024*1024){res.writeHead(413).end();return;}}
  if(pathname==='/auth/register' && loginStatus===200){
    const {selectedPlan}=JSON.parse(Buffer.concat(registration).toString('utf8'));
    overrides.set('GET /analytics/summary',{body:{...summary,selectedPlan,planType:'none',planName:'No plan',quota:0,quotaRemaining:0,planAccessActive:false,productPreparationEnabled:false}});
  }
  const custom=overrides.get(`${req.method} ${pathname}`)||overrides.get(pathname);
  if (pathname === '/auth/terms' && req.headers.authorization === 'Bearer rotated-fixture-session') {
    res.writeHead(401, {'Content-Type':'application/json'}).end(JSON.stringify({error:'ACCOUNT_SESSION_REQUIRED'}));
    return;
  }
  // Use the actual multipart ID and check the exact SKU at the synthetic API boundary.
  if (productRequest && custom?.upload) {
    const form=await new Response(Buffer.concat(registration),{headers:{'Content-Type':req.headers['content-type']}}).formData();
    const file=form.get(pathname.endsWith('/bulk') ? 'cloth_images' : 'cloth_image');
    if (!file?.size || form.get('garment_type') !== custom.upload.family || form.get('category') !== custom.upload.category) {
      res.writeHead(400).end(); return;
    }
  }
  if (productRequest && pathname==='/sdk/garments' && custom && (!custom.upload || custom.body.status==='catalog_only')) {
    const form=await new Response(Buffer.concat(registration),{headers:{'Content-Type':req.headers['content-type']}}).formData();
    const garmentId=form.get('garment_id');
    if (!form.get('cloth_image')?.size || form.get('garment_type')!==(custom.upload?.family || 'upper') || !/^setup-[a-f0-9-]{36}$/.test(garmentId)) {
      res.writeHead(400).end();return;
    }
    const garment={...custom.body,garmentId};
    const items=overrides.get('GET /sdk/garments')?.body.items || [];
    overrides.set('GET /sdk/garments',{body:{items:[...items,garment]}});
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(garment));return;
  }
  if (productRequest && pathname.startsWith('/sdk/matches/')) {
    const {productId}=JSON.parse(Buffer.concat(registration).toString());
    const item=overrides.get('GET /sdk/garments')?.body.items.find(g=>pathname==='/sdk/matches/'+g.garmentId+'/confirm');
    if (!item?.cacheKey || item.status!=='ready' || item.confirmedProductId || productId!=='tee-010') {
      res.writeHead(409).end();return;
    }
    item.confirmedProductId=productId;
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({ok:true,productId,garmentId:item.garmentId}));return;
  }
  if(custom){if(custom.delay)await delay(custom.delay);res.writeHead(custom.status||200,{'Content-Type':custom.raw?'text/html':'application/json'});res.end(custom.raw||JSON.stringify(custom.body));return;}
  let status=200,data={ok:true};
  if((pathname==='/auth/login'||pathname==='/auth/register')) {status=loginStatus;data=status===200?{apiKey:'synthetic-website-session-key',adminAuthorized:true}:{error:loginError};}
  else if(pathname==='/auth/terms') {status=termsDown?503:200;data=termsDown?{error:'SYNTHETIC_PRIVATE_DATABASE_DETAILS'}:{accepted:true,...terms};}
  else if(pathname==='/admin/verify')data={ok:true};
  else if(pathname==='/analytics/identity')data={companyName:summary.companyName,email:summary.email};
  else if(pathname==='/analytics/summary')data=summary;
  else if(pathname==='/account/profile')data=profile;
  else if(pathname==='/sdk/garments'||pathname==='/sdk/catalog')data={items:[]};
  else if(pathname==='/analytics/api-key/status')data={exists:false};
  else if(pathname==='/shopify/status')data={installation:{id:1,shopDomain:'fixture.myshopify.com',shopName:'Synthetic Store',status:'active',lastSyncedAt:'2026-01-01T12:00:00Z'}};
  else if(pathname==='/shopify/preparation')data={counts:{},failures:[]};
  else if(pathname==='/shopify/sync'){status=202;data={ok:true,status:'pending'};}
  else if(pathname==='/shopify/prepare')data={busy:false,paused:true,items:[]};
  else if(pathname==='/health')data={status:'ok'};
  else if(pathname==='/ready'){status=ready?200:503;data={status:ready?'ready':'not_ready',checks:{database:true,redis:true,ai:{status:ready?'ready':'not_ready'}}};}
  else if(pathname==='/admin/overview')data={totals:{users:0,activeApiKeys:0,rendersThisMonth:0,pendingGarments:0,emailsSent:0,emailsFailed:0},plans:[],recentUsers:[],dailyUsage:[],signups:[]};
  else if(pathname==='/admin/website')data={pageViewsLast30Days:0,demoStartsLast30Days:0,demoSuccessLast30Days:0,ctaClicksLast30Days:0,topPages:[],eventsByDay:[]};
  else if(pathname==='/admin/ops')data={health:{database:true,redis:true,aiReachable:false,aiReady:false,aiStatus:'not_ready',queueDepth:0},renderStats:{total:0,pending:0,complete:0,failed:0},recentFailures:[],dailyTraffic:[]};
  else if(pathname.startsWith('/admin/tryon-results')||pathname.startsWith('/admin/garments'))data={items:[]};
  res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));
});
await new Promise(r=>api.listen(0,'127.0.0.1',r));const apiOrigin=`http://127.0.0.1:${api.address().port}`;
Object.assign(env,{NODE_ENV:'production',CIRCLE_NODE_TOTAL:'3',NEXT_TELEMETRY_DISABLED:'1',NEXT_DIST_DIR:`.next-review/website-${id}`,DRAPIXAI_PUBLIC_INDEXING:'0',NEXT_PUBLIC_WEB_BASE_URL:origin,NEXT_PUBLIC_API_BASE_URL:apiOrigin,DRAPIXAI_API_URL:apiOrigin,NEXTAUTH_URL:origin,NEXTAUTH_SECRET:crypto.randomBytes(48).toString('hex'),ADMIN_SESSION_SECRET:crypto.randomBytes(48).toString('hex'),DASHBOARD_SESSION_SECRET:crypto.randomBytes(48).toString('hex'),DRAPIXAI_DASHBOARD_PROXY_TOKEN:'synthetic-website-proxy',DRAPIXAI_AUTH_SYNC_TOKEN:'synthetic-website-sync',NEXT_PUBLIC_GOOGLE_AUTH_ENABLED:'0',GOOGLE_CLIENT_ID:'',GOOGLE_CLIENT_SECRET:'',NEXT_PUBLIC_DEMO_VIDEO_URL:'https://www.youtube-nocookie.com/embed/local-fixture',NEXT_PUBLIC_SHOPIFY_APP_INSTALL_URL:''});
let next,browser,page;let serverLog='';const pending=new Set();const pass=s=>{report.checks.push(s);console.log('PASS '+s);};
const child=async(args,name)=>{const log=fs.openSync(path.join(out,name+'.log'),'w');const p=spawn(process.execPath,args,{cwd:web,env,windowsHide:true,stdio:['ignore',log,log]});let timer;try{const code=await Promise.race([new Promise(r=>p.on('exit',r)),new Promise((_,reject)=>{timer=setTimeout(()=>{p.kill();reject(Error('Owned build deadline exceeded'));},300000);})]);generated=new Map([...before].map(([name])=>[name,fs.readFileSync(path.join(web,name))]));assert.equal(code,0,name+' failed; inspect log');}finally{clearTimeout(timer);fs.closeSync(log);}};
const run = async () => {
  await child(['node_modules/next/dist/bin/next','build','--webpack'],'build');generated=new Map([...before].map(([name])=>[name,fs.readFileSync(path.join(web,name))]));
  const clientDir=path.join(root,'apps/web',env.NEXT_DIST_DIR,'static');
  const clientScripts=fs.readdirSync(clientDir,{recursive:true}).filter(file=>file.endsWith('.js'));
  assert.ok(clientScripts.length>0);
  for(const file of clientScripts){
    const bytes=fs.readFileSync(path.join(clientDir,file));
    for(const value of [env.NEXTAUTH_SECRET,env.ADMIN_SESSION_SECRET,env.DASHBOARD_SESSION_SECRET,env.DRAPIXAI_DASHBOARD_PROXY_TOKEN,env.DRAPIXAI_AUTH_SYNC_TOKEN]){
      assert.ok(!bytes.includes(value),'Server secret embedded in a client script');
    }
  }
  pass('Isolated private production build completed with synthetic configuration');
  Object.assign(env,{DRAPIXAI_GOOGLE_AUTH_ENABLED:'1', GOOGLE_CLIENT_ID:'fixture.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET:'synthetic-runtime-only-secret'});
  next=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(port)],{cwd:web,env,windowsHide:true,stdio:['ignore','pipe','pipe']});next.stdout.on('data',d=>serverLog=(serverLog+d).slice(-32768));next.stderr.on('data',d=>serverLog=(serverLog+d).slice(-32768));
  let live=false;for(let i=0;i<80;i++){assert.equal(next.exitCode,null);if((await fetch(origin+'/auth/login').catch(()=>null))?.ok){live=true;break;}await delay(250);}assert.ok(live);
  browser=await chromium.launch({channel:'chrome',headless:true,args:process.env.DRAPIXAI_CPU_ONLY==='1'?['--disable-gpu']:[]});const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
  await context.route('**/*',route=>{const url=new URL(route.request().url());if([origin,apiOrigin].includes(url.origin)||['data:','blob:'].includes(url.protocol))return route.continue();report.externalRequestsBlocked.push(url.origin);return route.abort();});
  const embedRequests = [];
  await context.route(env.NEXT_PUBLIC_DEMO_VIDEO_URL, async route => {
    embedRequests.push(await route.request().allHeaders());
    await route.fulfill({contentType:'text/html', body:'<title>Local video fixture</title>'});
  });
  page=await context.newPage();page.on('pageerror',error=>report.errors.push(error.message));page.setDefaultTimeout(15000);page.setDefaultNavigationTimeout(30000);
  page.on('request',r=>pending.add(r));page.on('requestfinished',r=>pending.delete(r));page.on('requestfailed',r=>pending.delete(r));
  const go=async route=>{await page.goto(origin+route,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.documentElement.dataset.theme||document.title.startsWith('Terms version not found')||document.title.startsWith('Account access temporarily'));};
  const internalLinks = new Map();
  const anchors = new Map();
  async function collectLinks() {
    const {path, ids, links} = await page.evaluate(() => ({
      path: location.pathname,
      ids: [...document.querySelectorAll('[id]')].map(el=>el.id),
      links: [...document.links].filter(a=>a.origin===location.origin && !a.hasAttribute('download'))
        .map(a=>[a.pathname,a.hash]),
    }));
    anchors.set(path,new Set([...(anchors.get(path) || []), ...ids]));
    for (const [to,hash] of links) internalLinks.set(path+' → '+to+hash,{from:path, to, hash});
  }
  const scan=async(label)=>{const regular=label.replace(' [dark]','');const headings={'/settings':'Keep the workspace simple and launch-ready.','/subscription':'Your plan and usage','/sdk-install':'Install DrapixAI on your store.'};if(headings[regular])await page.getByRole('heading',{name:headings[regular],exact:true}).waitFor();if(label.endsWith(' [dark]')&&regular!=='/sdk-install')await page.waitForFunction(()=>{const main=[...document.querySelectorAll('main')].find(el=>el.getClientRects().length>0);return main&&getComputedStyle(main).color==='rgb(237, 242, 237)';});await page.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});await page.waitForFunction(()=>document.title.trim().length>0,{},{timeout:5000});await collectLinks();await page.evaluate(axe);const result=await page.evaluate(async()=>await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}}));report.accessibility.push({route:label,violations:result.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))})),manualReview:result.incomplete.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)}))});};
  await page.setViewportSize({width:390,height:844});
  await go('/auth/register?plan=starter');
  await page.getByRole('button',{name:'Reject optional',exact:true}).click();
  await page.getByRole('heading',{name:'Your privacy choices'}).waitFor({state:'hidden'});
  assert.ok(await page.getByRole('heading',{name:'Create your workspace.'}).evaluate(el=>{
    const rect=el.getBoundingClientRect();
    return rect.top>=0 && rect.bottom<=innerHeight;
  }), 'First consent choice should leave the start of registration in view');
  await page.setViewportSize({width:1440,height:1000});
  await go('/');
  const submitAndCheckNavigation = async (sessionPath, destination, buttonName) => {
    const [session, document] = await Promise.all([
      page.waitForResponse(res => res.url() === origin + sessionPath && res.request().method() === 'POST'),
      page.waitForResponse(res => res.url() === origin + destination && res.request().method() === 'GET'
        && res.request().isNavigationRequest() && res.request().frame() === page.mainFrame()),
      page.getByRole('button', {name:buttonName, exact:true}).click(),
    ]);
    assert.equal(session.status(), 200);
    assert.equal(document.status(), 200);
    if (destination === '/admin') {
      assert.equal(document.headers()['cache-control'], 'no-store, private');
      assert.equal(document.headers().pragma, 'no-cache');
    }
  };
  const verifyMerchantSignIn = async () => {
    await go('/dashboard#catalog-import');
    const entry = new URL(page.url());
    assert.equal(entry.pathname, '/auth/login');
    assert.equal(entry.searchParams.get('next'), '/dashboard');
    await page.getByLabel('Email', {exact:true}).fill(summary.email);
    await page.getByLabel('Password', {exact:true}).fill('synthetic-fixture-password');
    const [summaryCheck] = await Promise.all([
      page.waitForResponse(res => res.url() === origin + '/api/dashboard/proxy/analytics/summary' && res.request().method() === 'GET'),
      submitAndCheckNavigation('/api/dashboard/session', '/dashboard', 'Sign in'),
    ]);
    assert.equal(summaryCheck.status(), 200);
    await page.getByText(summary.customerId, {exact:true}).waitFor();
    assert.equal(new URL(page.url()).pathname, '/dashboard');
    assert.equal(new URL(page.url()).hash, '#catalog-import');
    await page.locator('#catalog-import').waitFor();
    pass('A signed-out merchant reaches the original dashboard and sees the correct customer ID immediately after signing in');
  };
  const verifyAdminSignIn = async () => {
    await go('/admin');
    const entry = new URL(page.url());
    assert.equal(entry.pathname, '/admin-access');
    assert.equal(entry.searchParams.get('next'), '/admin');
    await page.getByLabel('Administrator email').fill('admin@fixture.invalid');
    await page.getByLabel('Authenticator code').fill('123456');
    await page.getByLabel('Password', {exact:true}).fill('synthetic-fixture-password');
    await submitAndCheckNavigation('/api/admin/session', '/admin', 'Continue');
    await page.getByRole('region', {name:'Customer lookup'}).getByLabel('Customer ID').waitFor();
    assert.equal(new URL(page.url()).pathname, '/admin');
    pass('Signing in after the protected admin redirect loads a fresh admin document and customer lookup without a manual refresh');
    // Use a second tab in the signed-in browser so Chromium handles the
    // secure, HTTP-only session cookie and the original 307 is observable.
    const probe = await context.newPage();
    try {
      for (const [reply, status] of [[{status:503}, 503], [{body:{...terms,accepted:false}}, 307]]) {
        overrides.set('GET /auth/terms', reply);
        const [response] = await Promise.all([
          probe.waitForResponse(r => r.url() === origin + '/admin' && r.request().isNavigationRequest()),
          probe.goto(origin+'/admin', {waitUntil:'commit'}),
        ]);
        assert.equal(response.status(), status);
        assert.equal(response.headers()['cache-control'], 'no-store, private');
        assert.equal(response.headers().pragma, 'no-cache');
        if (status === 307) assert.equal(new URL(response.headers().location, origin).pathname, '/auth/terms');
      }
    } finally {
      overrides.delete('GET /auth/terms');
      await probe.close();
    }
    pass('Admin HTML, terms redirects and access-check outages prevent caching');
  };
  const {publicRoutes,protectedRoutes} = await import('./lib/website-routes.mjs');
  if (process.argv.includes('--speed') || process.argv.includes('--speed-mobile') || process.argv.includes('--with-speed')) {
    speedProbe = true;
    const guest = await context.storageState();
    await verifyMerchantSignIn();
    const merchant = await context.storageState();
    await verifyAdminSignIn();
    const admin = await context.storageState();
    const {measureWebsite} = await import('./measure-website-speed.mjs');
    await measureWebsite({browser, guest, merchant, admin, origin, out, requests, publicRoutes, mobile:process.argv.includes('--speed-mobile'), customerId:summary.customerId});
    pass('Production page timings with synthetic API latency');
    speedProbe = false;
    if (!process.argv.includes('--with-speed')) return;
    await context.clearCookies();
    await go('/');
  }
  if (process.argv.includes('--account-sign-in') || process.argv.includes('--admin-sign-in')) {
    if (process.argv.includes('--account-sign-in')) await verifyMerchantSignIn();
    await verifyAdminSignIn();
    assert.deepEqual(report.errors, []);
    return;
  }
  // Exercise the real BFF, encrypted dashboard cookie and NextAuth JWT locally.
  // The provider callback itself is outside this synthetic browser test.
  const {encode} = createRequire(path.join(web,'package.json'))('next-auth/jwt');
  overrides.set('POST /auth/login',{body:{apiKey:'rotated-fixture-session'}});
  const login = await page.evaluate(async email => (await fetch('/api/dashboard/session', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({mode:'login',email,password:'synthetic-fixture-password'}),
  })).status, summary.email);
  overrides.delete('POST /auth/login');
  assert.equal(login,200);
  const dashboardCookie = async () => (await context.cookies()).find(c => c.name==='__Host-drapixai_dashboard_session');
  const stale = await dashboardCookie();
  assert.ok(stale?.httpOnly);
  const jwtName = 'next-auth.session-token';
  await context.addCookies([{name:jwtName,url:origin,httpOnly:true,sameSite:'Lax',
    value:await encode({secret:env.NEXTAUTH_SECRET,token:{apiKey:'fresh-fixture-session',sub:'synthetic-merchant'}})}]);
  const [termsRead] = await Promise.all([
    page.waitForResponse(r=>r.url()===origin+'/api/dashboard/terms' && r.request().method()==='GET'),
    go('/auth/terms?next=%2Fdashboard'),
  ]);
  assert.equal(termsRead.status(),200);
  await page.waitForURL(origin+'/dashboard');
  await page.getByText(summary.customerId,{exact:true}).waitFor();
  const fresh = await dashboardCookie();
  assert.ok(fresh?.httpOnly && fresh.secure && fresh.sameSite==='Strict' && fresh.value!==stale.value);
  await context.clearCookies({name:jwtName});
  await page.reload();
  await page.getByText(summary.customerId,{exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname,'/dashboard');
  await context.clearCookies();
  await go('/');
  pass('Rotated dashboard cookie recovers from a fresh synthetic NextAuth JWT and survives refresh without it');
  const mobile = await browser.newContext({
    viewport:{width:390,height:844}, deviceScaleFactor:2, isMobile:true, hasTouch:true,
  });
  try {
    const vitals = [];
    await mobile.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.href === apiOrigin + '/performance/home' && request.method() === 'POST') {
        vitals.push({data:request.postDataJSON(),headers:await request.allHeaders()});
        return route.fulfill({status:204, headers:{'Access-Control-Allow-Origin':origin}});
      }
      if ([origin,apiOrigin].includes(url.origin)) return route.continue();
      return route.abort();
    });
    const phone = await mobile.newPage();
    const cdp = await mobile.newCDPSession(phone);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline:false,latency:150,downloadThroughput:1600000/8,uploadThroughput:750000/8,
    });
    await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
    await phone.addInitScript(() => {
      window.fixtureLcp = 0;
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) window.fixtureLcp = entry.startTime;
      }).observe({type:'largest-contentful-paint',buffered:true});
    });
    await phone.goto(origin,{waitUntil:'load'});
    await phone.getByRole('heading',{name:'DrapixAI virtual try-on',exact:true}).waitFor();
    await phone.getByRole('button',{name:'Customize',exact:true}).click();
    const metric = await phone.evaluate(() => ({
      firstPaintMs:Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0),
      observedLcpMs:Math.round(window.fixtureLcp), loadMs:Math.round(performance.getEntriesByType('navigation')[0].loadEventEnd),
      documentWidth:document.documentElement.scrollWidth, viewport:innerWidth,
    }));
    assert.ok(metric.firstPaintMs>0 && metric.loadMs>0 && metric.documentWidth<=metric.viewport);
    assert.equal(vitals.length,0);
    const scriptPath = await phone.locator('script[src*="/_next/static/"]').first().getAttribute('src');
    const scriptResponse = await fetch(new URL(scriptPath,origin), {headers:{'Accept-Encoding':'gzip'}});
    assert.equal(scriptResponse.status,200);
    assert.match(scriptResponse.headers.get('cache-control') || '', /immutable/);
    assert.match(scriptResponse.headers.get('content-encoding') || '', /gzip|br/);
    await scriptResponse.arrayBuffer();
    await phone.getByLabel('Measure homepage speed on future visits').check();
    await phone.getByRole('button',{name:'Save choices',exact:true}).click();
    await phone.reload({waitUntil:'load'});
    await phone.getByRole('button',{name:'Open navigation'}).click();
    await phone.getByRole('button',{name:'Close navigation'}).waitFor();
    const mobileTrust=phone.getByRole('navigation',{name:'Mobile navigation'}).getByRole('link',{name:'Trust Center'});
    await mobileTrust.focus();
    await mobileTrust.press('Escape');
    assert.ok(await phone.getByRole('button',{name:'Open navigation'}).evaluate(el=>document.activeElement===el));
    await phone.goto(origin+'/privacy');
    await phone.waitForTimeout(250);
    assert.ok(vitals.some(item=>item.data.metric==='LCP'),'expected an opted-in LCP measurement');
    for (const item of vitals) {
      assert.deepEqual(Object.keys(item.data).sort(),['consent','metric','rating']);
      assert.equal(item.headers.cookie,undefined);
      assert.equal(item.headers.referer,undefined);
    }
    await phone.goto(origin,{waitUntil:'load'});
    const seeExample = phone.getByRole('link',{name:'See before and after',exact:true});
    assert.equal(await seeExample.getAttribute('href'),'/demo#examples');
    await seeExample.tap();
    await phone.waitForURL(origin+'/demo#examples');
    await phone.waitForFunction(()=>document.documentElement.dataset.theme);
    const phoneSlider = phone.getByRole('slider');
    await phoneSlider.waitFor();
    await phoneSlider.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    assert.ok(await phoneSlider.evaluate(el=>{
      const rect=el.getBoundingClientRect();
      return document.elementFromPoint(rect.right-6,rect.top+rect.height/2)===el;
    }), 'The right end of the comparison slider must accept touch input');
    const support=phone.getByRole('button',{name:'Open support assistant'});
    assert.equal(await support.evaluate(el=>getComputedStyle(el).position),'static');
    await support.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await support.tap();
    await phone.getByRole('dialog').waitFor();
    await phone.keyboard.press('Escape');
    await phone.getByRole('dialog').waitFor({state:'hidden'});
    report.mobilePerformance = {downloadMbps:1.6,uploadMbps:0.75,latencyMs:150,cpuSlowdown:4,...metric};
    pass('Cold mobile homepage and navigation work with slow network and CPU; field ratings require a separate opt-in');
  } catch (error) {
    const phone = mobile.pages()[0];
    if (phone) {
      report.mobileFailurePath = new URL(phone.url()).pathname;
      await phone.screenshot({path:path.join(out,'mobile-failure.png')}).catch(()=>undefined);
    }
    throw error;
  } finally { await mobile.close(); }
  const verifyShopifyCopy = async (route, steps) => {
    const main = page.locator('main').first();
    if (steps) {
      const flow = main.getByRole('list',{name:'From Shopify to storefront try-on'});
      await flow.waitFor();
      assert.deepEqual(await flow.locator('li > strong').allTextContents(),
        ['Connect Shopify','Auto-sync eligible garments','Auto-cache for try-on'],route);
      const instructions = await flow.innerText();
      for (const text of ['Add block → Apps → DrapixAI Try-On','up to five queued tops','encrypted garment cache','Prepare next batch']) {
        assert.ok(instructions.includes(text), route + ' missing ' + text);
      }
      assert.equal(await main.getByRole('link',{name:'Import a CSV in the dashboard'}).getAttribute('href'),'/dashboard#catalog-import');
      await main.getByText('Not on Shopify? Upload garments manually',{exact:true}).waitFor();
    }
    const copy = await main.innerText();
    for (const text of ['automatically imports eligible Tops, Bottoms, Full Body / One-Pieces','sarees, dupattas, shawls',
      'multi-wrap','catalog only','before publishing','Syncing and caching garments does not use try-on credits',
      'A successful result counts once delivery is confirmed.']) {
      assert.ok(copy.includes(text), route + ' missing ' + text);
    }
  };
  for(const route of publicRoutes){
    await go(route);
    if (route === '/auth/terms') {
      await page.locator('#terms-feedback[role="alert"]').filter({hasText:'Your session has expired. Sign in again to continue.'}).waitFor();
      const again = page.getByRole('link',{name:'Sign in again',exact:true});
      assert.equal(await again.getAttribute('href'),'/auth/login?next=%2Fonboarding');
      assert.equal(await page.locator('main input[type=checkbox]').count(),0);
      assert.ok(await again.evaluate(link=>link.getBoundingClientRect().bottom<=innerHeight));
      pass('Expired terms session offers immediate sign-in without an inactive checkbox');
    }
    await scan(route);
    if (['/','/docs','/virtual-try-on','/help','/pricing'].includes(route)) {
      if (route === '/pricing') {
        await page.locator('summary').filter({hasText:'How do I add my first product?'}).click();
        await scan('/pricing [product setup]');
      }
      await verifyShopifyCopy(route, route === '/docs');
    }
    if (route === '/privacy' || route === '/contact') {
      const officer = page.locator('article p').filter({hasText:'Tanish Patel — Designated Partner & Grievance Officer'});
      assert.equal(await officer.count(), 1);
      assert.match(await officer.innerText(), /Ahmedabad, Gujarat 380060, India/);
      assert.equal(await officer.getByRole('link',{name:'support@drapixai.com'}).getAttribute('href'),'mailto:support@drapixai.com');
      assert.equal(await officer.getByRole('link',{name:'+91 63510 79022'}).getAttribute('href'),'tel:+916351079022');
      if (route === '/privacy') {
        const register = await page.locator('article section').filter({hasText:'Subprocessor Register'}).innerText();
        for (const term of ['Oracle Cloud Infrastructure','Mumbai, India','S3 and KMS','ap-south-1','Neon PostgreSQL',
          'Singapore','ap-southeast-1','Google OAuth','Razorpay','Shopify','Resend','Zoho Mail','DPAs','Sign-off is pending']) {
          assert.ok(register.includes(term), 'Missing register disclosure: ' + term);
        }
      }
    }
  }
  pass('All public pages, archived/current terms, account forms and 404 states scanned');
  pass('Public Shopify guidance distinguishes sync, catalog-only families, approval and credit use');
  await go('/changelog');
  assert.ok((await page.locator('main').innerText()).includes('Merchant preview and billing guide'));
  await go('/help');
  const python = await page.locator('pre').filter({hasText:'def preview('}).innerText();
  await page.getByRole('link',{name:'Run the REST API test with curl'}).click();
  await page.waitForURL(origin+'/docs#api-example');
  const curl = await page.locator('pre').filter({hasText:'DRAPIXAI_SERVER_KEY'}).filter({hasText:'delivery-nonce'}).innerText();
  for (const example of [python,curl]) {
    for (const field of ['Idempotency-Key','X-DrapixAI-Eligibility','shopper_consent','privacy_policy_version','x-drapixai-tryon-result-id','x-drapixai-delivery-nonce','/confirm']) {
      assert.ok(example.includes(field), 'Missing REST example field ' + field);
    }
  }
  pass('Help and developer examples include consent, request identity and delivery confirmation');
  await go('/');
  const price = (minor, locale) => (minor / 100).toLocaleString(locale, { minimumFractionDigits: minor % 100 ? 2 : 0 });
  const pair = rates => '₹' + price(rates.INR, 'en-IN') + ' or US$' + price(rates.USD, 'en-US');
  await page.getByRole('heading',{name:'Test try-on in your store for '+pilot.days+' days.',exact:true}).waitFor();
  assert.equal(await page.getByRole('link',{name:'Join the waitlist',exact:true}).getAttribute('href'),'https://drapixai.com/');
  const home = await page.locator('main:visible').innerText();
  const regionalFee='₹'+price(publicTrial.amountMinor.INR,'en-IN')+' in India';
  const abroad='US$'+price(publicTrial.amountMinor.USD,'en-US')+' equivalent';
  assert.ok(home.includes(regionalFee) && home.includes(abroad) && home.includes(pilot.quota+' confirmed try-ons'));
  assert.ok(!home.includes(pair(trial.amountMinor)) && home.includes(publicTrial.quota+' Standard try-ons'));
  const sdkDisclosure = page.locator('details:visible').filter({hasText:'Storefront SDK example'});
  assert.equal(await sdkDisclosure.evaluate(el=>el.open),false);
  await sdkDisclosure.locator('summary').press('Enter');
  await sdkDisclosure.getByRole('region',{name:'SDK installation example'}).waitFor();
  await page.getByRole('link',{name:'Compare plans',exact:true}).click();
  await page.waitForURL(origin+'/pricing#monthly-plans');
  const monthly = page.getByRole('region',{name:'Compare monthly plans.'});
  for (const plan of [starter, growth]) {
    const card = monthly.locator('article').filter({has:page.getByRole('heading',{name:plan.name,exact:true})});
    const details = await card.innerText();
    assert.ok(details.includes(pair(plan.monthlyAmountMinor)));
    assert.ok(details.includes(plan.quota.toLocaleString('en-US') + ' successful try-ons'));
    for (const benefit of plan.features) assert.ok(details.includes(benefit));
  }
  assert.ok((await page.locator('#pay-as-you-go-api:visible').innerText()).includes('₹' + price(apiMetered.unitAmountMinor, 'en-IN') + ' per successful'));
  const paidTrial = await page.locator('#paid-trial:visible').innerText();
  const supportedMarketFee = 'US$' + price(publicTrial.amountMinor.USD,'en-US') + ' in other supported markets';
  assert.ok(paidTrial.includes(regionalFee) && paidTrial.includes(supportedMarketFee) && paidTrial.includes(publicTrial.quota + ' confirmed Standard'));
  assert.ok(paidTrial.includes('either INR or USD') && !paidTrial.includes('EUR'));
  assert.ok(paidTrial.includes(publicTrial.reminderHours+' hours') && !paidTrial.includes(pair(trial.amountMinor)));
  assert.ok((await monthly.innerText()).includes('confirms delivery of an approved preview'));
  for (const [selector,expected] of [['#top-ups',topUp.minimum+' credits'],['#founder-offer',founders.slots+' places'],['#pay-as-you-go-api details','Active AutoPay is required']]) {
    const panel=page.locator(selector);
    await panel.locator('summary').press('Enter');
    assert.ok((await panel.innerText()).includes(expected),selector);
    if (selector==='#top-ups') {
      const input=panel.getByLabel('Top-up credits');
      for (const credits of [100,101,topUp.minimum,topUp.minimum-1]) {
        await input.fill(String(credits));
        const equivalent=panel.locator('output');
        if(credits<topUp.minimum) await equivalent.getByText(/Enter a whole number/).waitFor();
        else await equivalent.getByText(credits+' Standard or '+Math.floor(credits/2)+' HD try-ons').waitFor();
        if(credits===101) assert.match(await equivalent.innerText(),/One credit remains/);
      }
    }
    await panel.locator('summary').press('Enter');
  }
  pass('Free pilot, public trial, top-ups, founder terms and API funding are distinct and keyboard accessible');
  pass('Home, trial, both subscription cards, plan features and API price agree with the public catalog');
  assert.ok((await monthly.innerText()).includes('Trial enrollment is currently closed.'));
  await monthly.getByRole('link',{name:'Read trial terms'}).click();
  await page.waitForURL(origin+'/pricing#paid-trial');
  await page.locator('#paid-trial:visible').getByText('Planned public trial · '+publicTrial.days+' days').waitFor();
  pass('Homepage SDK disclosure, monthly plan comparison and separate paid trial terms work for guests');
  const volume=page.getByLabel('Successful try-ons per month');
  for (const count of [0, starter.quota, starter.quota + 1, growth.quota, growth.quota + 1]) {
    const amount = '₹' + price(count * apiMetered.unitAmountMinor, 'en-IN');
    const exceeded = [starter, growth].filter(plan => count > plan.quota).length;
    await volume.fill(String(count));
    await page.locator('#calculator output').getByText(amount, {exact:true}).last().waitFor();
    const fit = page.locator('#calculator a');
    if(count===0) assert.equal(await fit.count(),0);
    else if(count>growth.quota) await fit.filter({hasText:'Enterprise'}).waitFor();
    else assert.equal(await fit.getAttribute('href'),'/auth/register?plan='+(count<=starter.quota?'starter':'growth'));
    assert.equal(await page.locator('#calculator output strong').last().innerText(),amount);
    assert.equal(await page.locator('#calculator output').getByText('Exceeds plan limit').count(),exceeded);
  }
  for(const invalid of ['-1','1.2','1e6','99999999']){
    await volume.fill(invalid);
    assert.equal(await volume.getAttribute('aria-invalid'),'true');
    assert.equal((await page.locator('#calculator output').innerText()).includes('₹'),false);
  }
  pass('INR estimates, monthly plan boundaries and invalid quantities checked');
  await go('/');
  await page.getByRole('link',{name:'See before and after',exact:true}).click();
  await page.waitForURL(origin+'/demo#examples');
  const comparison=page.getByRole('slider');
  await page.waitForFunction(()=> {
    const rect = [...document.querySelectorAll('#example-photo')].find(el=>el.getClientRects().length)?.getBoundingClientRect();
    return rect && rect.top >= 0 && rect.top < window.innerHeight / 2;
  });
  assert.equal(requests.filter(r=>r.path==='/demo/tryon').length,0);
  await comparison.press('End');
  assert.equal(await comparison.inputValue(),'100');
  await comparison.press('Home');
  assert.equal(await comparison.inputValue(),'0');
  await page.getByRole('button',{name:'Teal blouse',exact:true}).click();
  assert.equal(await comparison.count(),0);
  await page.getByRole('button',{name:'Green shirt',exact:true}).click();
  await comparison.waitFor();
  pass('Keyboard comparison and result-only example work without generation');
  const gallery = page.locator('#examples:visible');
  await gallery.getByRole('button',{name:'Split view',exact:true}).click();
  assert.equal(await comparison.inputValue(),'50');
  await gallery.locator('img').evaluateAll(images=>Promise.all(images.map(img=>img.decode())));
  await gallery.screenshot({path:path.join(out,'01-demo.png')});
  overrides.set('POST /demo/queue',{body:{enabled:true,ready:false,position:2,estimateSeconds:10}});
  const demoFiles=page.locator('#live-demo-form input[type=file]');
  for (let i=0;i<2;i++) await demoFiles.nth(i).setInputFiles(path.join(web,'app/demo/examples/green-shirt.webp'));
  const permission=page.locator('#live-demo-form input[type=checkbox]');
  const generate=page.getByRole('button',{name:'Create free preview'});
  assert.ok(await generate.isDisabled());
  await permission.check();
  const queued=page.waitForRequest(r=>r.url().endsWith('/demo/queue') && r.method()==='POST');
  await generate.click();
  const reservation=await queued;
  assert.equal(reservation.headers()['x-drapixai-eligibility'],'adult');
  const {queueNonce}=reservation.postDataJSON();
  assert.match(queueNonce,/^[a-f0-9]{64}$/);
  assert.deepEqual(reservation.postDataJSON(),{queueNonce,cancel:false});
  await page.getByText(/Queue position 2/).waitFor();
  const withdrawn=page.waitForRequest(r=>r.url().endsWith('/demo/queue') && r.method()==='POST' && r.postDataJSON().cancel);
  await permission.uncheck();
  assert.deepEqual((await withdrawn).postDataJSON(),{queueNonce,cancel:true});
  assert.equal(requests.filter(r=>r.path==='/demo/tryon').length,0);
  overrides.delete('POST /demo/queue');
  pass('Demo reserves a place without photos and cancels on consent withdrawal');
  await gallery.getByRole('link',{name:'Compare plans',exact:true}).click();
  await page.waitForURL(origin+'/pricing#monthly-plans');
  await monthly.getByRole('link',{name:'Continue with '+starter.name}).waitFor();
  await page.evaluate(()=>document.fonts.ready);
  await monthly.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
  await page.screenshot({path:path.join(out,'02-plans.png')});
  assert.equal(await monthly.getByRole('link',{name:'Create a workspace without choosing a plan'}).getAttribute('href'),'/auth/register');
  await monthly.getByRole('link',{name:'Continue with '+starter.name}).click();
  const preference = page.getByRole('combobox',{name:'Plan preference'});
  await preference.waitFor();
  assert.equal(await preference.inputValue(),'starter');
  await preference.selectOption('');
  await page.getByText('You can choose a plan after signup.').waitFor();
  await go('/auth/register?plan=pro');
  assert.equal(await preference.count(),0);
  pass('Saved comparison leads to monthly plans, optional signup and changeable preferences. Retired plans are ignored.');
  await go('/demo');
  const loadVideo = page.getByRole('button', {name:'Load external video', exact:true});
  await loadVideo.waitFor();
  assert.equal(embedRequests.length, 0);
  assert.equal(await page.locator('iframe').count(), 0);
  await Promise.all([page.waitForResponse(env.NEXT_PUBLIC_DEMO_VIDEO_URL), loadVideo.click()]);
  assert.equal(embedRequests.length, 1);
  assert.equal(embedRequests[0].referer, undefined);
  assert.equal(await page.evaluate(() => localStorage.getItem('drapixaiVisitorId')), null);
  pass('Optional video contacted its simulated provider only after its separate load button, without a referrer or analytics identifier');
  await go('/docs#agent-install');
  const agentGuide = page.getByRole('region', {name: 'Install with your coding agent', exact: true});
  const release = JSON.parse(fs.readFileSync(path.join(web,'app/lib/storefront-installer-release.json'),'utf8'));
  const archive = await context.request.get(origin+release.archivePath);
  assert.equal(archive.status(),200);
  assert.equal(crypto.createHash('sha256').update(await archive.body()).digest('hex'),release.sha256);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.fixtureClipboard=text;}}}));
  await agentGuide.getByRole('button',{name:'Copy install command'}).click();
  const command = await page.evaluate(()=>window.fixtureClipboard);
  assert.equal(command,`npx --yes --ignore-scripts "${origin}${release.archivePath}" --apply`);
  await agentGuide.getByRole('button',{name:'Copy agent instructions'}).click();
  const handoff = await page.evaluate(()=>window.fixtureClipboard);
  assert.ok(handoff.includes(origin+release.archivePath) && handoff.includes('--json') && handoff.includes('server secrets'));
  await agentGuide.screenshot({path:path.join(out,'agent-install-guide.png')});
  pass('Public agent guide copies the versioned command and instructions and serves the matching installer bytes');
  await go('/auth/login');await page.getByLabel('Email',{exact:true}).fill('merchant@fixture.invalid');await page.getByLabel('Password',{exact:true}).fill('synthetic-fixture-password');
  loginStatus=401;await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({hasText:'email or password'}).waitFor();assert.equal(await page.getByLabel('Email',{exact:true}).getAttribute('aria-invalid'),'true');
  loginStatus=503;await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({hasText:'temporarily unavailable'}).waitFor();assert.ok(!await page.locator('[role="alert"]:not(#__next-route-announcer__)').innerText().then(s=>s.includes('INVALID_CREDENTIALS')));
  await delay(2800);assert.ok(await page.locator('[role="alert"]:not(#__next-route-announcer__)').isVisible());
  pass('Login distinguishes invalid credentials from outage; identifies fields and retains the error message');
  await go('/pricing#monthly-plans');
  await monthly.getByRole('button',{name:'HD',exact:true}).click();
  await monthly.getByText('HD subscriptions are not open yet').waitFor();
  assert.equal(await monthly.getByRole('link',{name:'Continue with '+growth.name}).count(),0);
  await monthly.getByRole('button',{name:'View Standard plans'}).click();
  pass('HD comparison cannot enroll an unapproved plan and Standard selection recovers');
  await monthly.getByRole('link',{name:'Continue with '+growth.name}).click();
  await preference.waitFor();
  assert.equal(await preference.inputValue(),'growth');
  assert.ok((await page.locator('main').innerText()).includes(pair(growth.monthlyAmountMinor)));
  const googleButton = page.getByRole('button',{name:'Continue with Google',exact:true});
  await googleButton.waitFor();
  const privacy = page.getByRole('link',{name:'Privacy Policy',exact:true});
  assert.ok(await privacy.evaluate(el=>{
    const rect=el.getBoundingClientRect();
    const cookie=document.querySelector('button[aria-controls="privacy-preferences-heading"]') ||
      [...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Cookie preferences');
    return cookie.getBoundingClientRect().top >= rect.bottom;
  }), 'Cookie preferences must stay clear of signup disclosures');
  await page.screenshot({path:path.join(out,'03-registration.png'),fullPage:true});
  assert.ok(await googleButton.isDisabled());
  const providers = await (await context.request.get(origin+'/api/auth/providers')).json();
  assert.equal(providers.google.callbackUrl,origin+'/api/auth/callback/google');
  assert.ok(!JSON.stringify(providers).includes(env.GOOGLE_CLIENT_SECRET));
  await page.getByRole('checkbox').check();
  assert.ok(await googleButton.isEnabled());
  assert.equal(await page.getByLabel('Work email',{exact:true}).inputValue(),'');
  pass('Google signup is enabled by runtime credentials and the terms choice without filling the email form');
  await page.getByLabel('Brand or company name').fill('Synthetic Merchant');
  await page.getByLabel('Work email',{exact:true}).fill('merchant@fixture.invalid');
  await page.getByRole('checkbox').check();
  const signupPassword = page.getByLabel('Password',{exact:true});
  const otpRequests = () => requests.filter(r => r.path === '/auth/register/request-otp').length;
  const beforeWeakPasswords = otpRequests();
  for (const weak of ['Short1!a', 'longlowercase!123', 'NOLOWERCASE!123', 'MissingDigitsHere!', 'MissingSymbol123']) {
    await signupPassword.fill(weak);
    await page.getByRole('button',{name:'Send verification code',exact:true}).click();
    assert.equal(await signupPassword.evaluate(input => input.validity.valid),false);
    assert.equal(otpRequests(),beforeWeakPasswords);
  }
  await signupPassword.fill('Synthetic-Fixture-123!');
  pass('Registration enforces password requirements before requesting an OTP');
  overrides.set('/auth/register/request-otp',{status:429,body:{error:'SYNTHETIC_PRIVATE'}});await page.getByRole('button',{name:'Send verification code',exact:true}).click();await page.locator('#register-feedback[role="alert"]').filter({hasText:'Too many requests'}).waitFor();
  overrides.delete('/auth/register/request-otp');await page.getByRole('button',{name:'Send verification code',exact:true}).click();await page.getByLabel('Email verification code',{exact:true}).fill('123456');
  loginStatus=400;loginError='INVALID_OR_EXPIRED_OTP';await page.getByRole('button',{name:'Verify and create workspace',exact:true}).click();await page.locator('#register-feedback[role="alert"]').filter({hasText:'invalid or has expired'}).waitFor();assert.equal(await page.getByLabel('Email verification code',{exact:true}).getAttribute('aria-invalid'),'true');await scan('/auth/register [invalid code]');
  pass('Registration handles request throttling and an invalid verification code with corrective field-linked errors');
  loginStatus=200;
  await page.getByLabel('Email verification code',{exact:true}).fill('654321');
  await submitAndCheckNavigation('/api/dashboard/session','/onboarding','Verify and create workspace');
  await page.waitForURL(origin+'/onboarding');
  await page.getByText('Photo preparation is paused.').waitFor();
  await page.locator('p').filter({hasText:growth.name+' is your saved preference.'}).waitFor();
  assert.equal(await page.locator('input[type=file]').count(),0);
  assert.equal(requests.filter(r=>r.method==='POST' && r.path==='/sdk/catalog/sync').length,0);
  await scan('/onboarding [paused, preference only]');
  await page.screenshot({path:path.join(out,'04-paused.png'),fullPage:true});
  const newAccount = overrides.get('GET /analytics/summary').body;
  assert.equal(newAccount.selectedPlan,'growth');
  overrides.set('GET /analytics/summary',{body:{...newAccount,productPreparationEnabled:true}});
  await page.getByRole('button',{name:'Check availability'}).click();
  await page.getByRole('heading',{name:'Add a product manually'}).waitFor();
  await page.screenshot({path:path.join(out,'05-onboarding.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const workspaceNav = page.getByRole('navigation',{name:'Workspace navigation'});
  for (const width of [320,390]) {
    await page.setViewportSize({width,height:844});
    assert.ok(await workspaceNav.evaluate(el=>el.scrollWidth<=el.clientWidth),'Workspace links must fit on phones');
  }
  await page.screenshot({path:path.join(out,'06-phone.png'),fullPage:true});
  await page.setViewportSize({width:1440,height:1000});
  const families = [
    ['upper', 'Shirt', 8], ['lower', 'Jeans', 7], ['one-piece', 'Jumpsuit', 3],
  ];
  const testPhoto = {name:'photo.webp',mimeType:'image/webp',buffer:fs.readFileSync(path.join(web,'app/demo/examples/green-shirt.webp'))};
  const notice='Not supported in this version: Sarees, dupattas, shawls, and other draped or multi-wrap garments';
  const selectSubtype = async (family,category,size,typeLabel,categoryLabel) => {
    const type=page.getByRole('combobox',{name:typeLabel,exact:true});
    await type.waitFor();
    assert.deepEqual(await type.locator('option').allTextContents(),['Tops','Bottoms','Full Body / One-Pieces']);
    await type.selectOption(family);
    const subtype=page.getByRole('combobox',{name:categoryLabel,exact:true});
    assert.equal(await subtype.locator('option:not([value=""])').count(),size);
    await subtype.selectOption(category);
  };
  const postTo = path => page.waitForResponse(r=>new URL(r.url()).pathname==='/api/dashboard/proxy/sdk/'+path && r.request().method()==='POST');
  await page.getByText(notice).first().waitFor();
  for (const [family,category,size] of families.slice(1)) {
    const item={productId:'sku-'+family,productName:category,category,garmentType:family};
    overrides.set('POST /sdk/catalog/sync',{body:{items:[item],skipped:[]}});
    overrides.set('POST /sdk/garments',{upload:{family,category},body:{garmentType:family,status:'catalog_only'}});
    await selectSubtype(family,category,size,'Garment type','Product type');
    await page.getByLabel('Product name').fill(category);
    await page.getByLabel('Product ID or SKU').fill(item.productId);
    await page.getByLabel('Garment photo').setInputFiles(testPhoto);
    const synced=postTo('catalog/sync'), uploaded=postTo('garments');
    await page.getByRole('button',{name:'Add product and check photo'}).click();
    assert.deepEqual((await synced).request().postDataJSON().items,[item]);
    assert.equal((await uploaded).status(),200);
    await page.getByText('Saved to your catalog.',{exact:false}).first().waitFor();
    assert.ok(!requests.some(r=>r.path.startsWith('/sdk/matches/') && r.method==='POST'));
  }
  await selectSubtype(...families[0],'Garment type','Product type');
  pass('Guided upload sends the selected family and SKU. Catalog-only photos never auto-confirm.');
  const firstProduct = {productId:'tee-010',productName:'Green shirt',garmentType:'upper'};
  const photo = {garmentId:'bulk-image',status:'ready',cacheKey:'fixture-ready',garmentType:'upper',productName:firstProduct.productName};
  const countCalls = (method,path) => requests.filter(r=>r.method===method && r.path===path).length;
  const matchCalls = () => requests.filter(r=>r.method==='POST' && r.path.startsWith('/sdk/matches/'));
  const submitProduct = async (status, fields={}) => {
    overrides.set('POST /sdk/garments',{body:{...photo,status,...fields}});
    await page.getByLabel('Product name').fill(firstProduct.productName);
    await page.getByLabel('Product ID or SKU').fill(firstProduct.productId);
    await page.getByLabel('Garment photo').setInputFiles(path.join(web,'app/demo/examples/green-shirt.webp'));
    const uploaded = page.waitForResponse(r=>r.url().endsWith('/sdk/garments') && r.request().method()==='POST');
    await page.getByRole('button',{name:'Add product and check photo'}).click();
    const garment = await (await uploaded).json();
    assert.match(garment.garmentId,/^setup-[a-f0-9-]{36}$/);
    return garment;
  };
  const confirmPhoto=page.getByRole('button',{name:'Confirm product and photo'});
  const allowance=page.getByRole('link',{name:'Review your try-on allowance'});
  const pendingPhoto=page.getByRole('status').filter({hasText:'Waiting for approval'});
  overrides.set('POST /sdk/catalog/sync',{body:{items:[firstProduct]}});
  overrides.set('GET /sdk/catalog',{body:{items:[firstProduct]}});
  const direct=await submitProduct('ready');
  await allowance.waitFor();
  assert.deepEqual(matchCalls().map(r=>r.path),['/sdk/matches/'+direct.garmentId+'/confirm']);
  assert.equal(await confirmPhoto.count(),0);
  assert.equal(await page.getByRole('link',{name:'Open private try-on'}).count(),0);
  pass('Email signup saves the plan. Paused intake blocks uploads. An approved single upload auto-matches without unlocking paid previews.');

  overrides.set('GET /sdk/garments',{body:{items:[photo]}});
  await go('/onboarding');
  await confirmPhoto.waitFor();
  assert.ok(await confirmPhoto.isDisabled());
  const delayed=await submitProduct('processing');
  await pendingPhoto.waitFor();
  assert.equal(matchCalls().length,1);
  assert.equal(await page.getByLabel('Prepared photo').locator('option').count(),2);
  await scan('/onboarding [processing and bulk]');
  overrides.set('GET /sdk/garments',{body:{items:[photo,{...delayed,status:'ready'}]}});
  await allowance.waitFor();
  assert.deepEqual(matchCalls().slice(1).map(r=>r.path),['/sdk/matches/'+delayed.garmentId+'/confirm']);
  pass('Polling matches the approved upload to its exact SKU once and leaves the unrelated bulk photo alone');

  overrides.set('GET /sdk/catalog',{body:{items:[firstProduct,
    {...firstProduct,productId:'unavailable',status:'catalog_only'},
    {...firstProduct,productId:'removed',status:'archived'}]}});
  overrides.set('GET /sdk/garments',{body:{items:[photo]}});
  await go('/onboarding');
  await page.getByLabel('Prepared photo').selectOption(photo.garmentId);
  assert.deepEqual(await page.getByLabel('Store product').locator('option').evaluateAll(options=>options.map(o=>o.value)),['',firstProduct.productId]);
  await page.getByLabel('Store product').selectOption(firstProduct.productId);
  assert.ok(await confirmPhoto.isEnabled());
  assert.ok(await page.getByRole('button',{name:'Add product and check photo'}).isDisabled());
  await confirmPhoto.click();
  await allowance.waitFor();
  assert.deepEqual(matchCalls().slice(2).map(r=>r.path),['/sdk/matches/bulk-image/confirm']);
  pass('Unmatched bulk photos still require manual selection and confirmation');

  for(const fields of [{cacheKey:null},{confirmedProductId:'existing-sku'}]){
    overrides.set('GET /sdk/garments',{body:{items:[]}});
    await go('/onboarding');
    await submitProduct('ready', fields);
    await page.getByText(/No saved match was replaced|already has a saved match/).waitFor();
    assert.equal(await confirmPhoto.count(),0);
    assert.equal(matchCalls().length,3);
  }
  pass('A missing cache key or existing photo match prevents automatic confirmation');

  overrides.set('GET /sdk/garments',{body:{items:[]}});
  await page.clock.install();
  await go('/onboarding');
  await submitProduct('pending');
  await pendingPhoto.waitFor();
  const readsBefore=countCalls('GET','/sdk/garments');
  await page.clock.fastForward(61_000);
  await page.getByRole('status').filter({hasText:'Review is still pending'}).waitFor();
  const readsAfter=countCalls('GET','/sdk/garments');
  assert.ok(readsAfter-readsBefore<=20);
  await page.clock.fastForward(9000);
  assert.equal(countCalls('GET','/sdk/garments'),readsAfter);
  await go('/onboarding');
  await submitProduct('pending');
  await pendingPhoto.waitFor();
  await page.getByRole('link',{name:'Open Shopify setup'}).click();
  await page.waitForURL(origin+'/sdk-install');
  const afterLeave=countCalls('GET','/sdk/garments');
  await page.clock.fastForward(9000);
  assert.equal(countCalls('GET','/sdk/garments'),afterLeave);
  assert.equal(matchCalls().length,3);
  pass('Pending review stops polling after one minute and navigation cancels outstanding onboarding work');
  for(const key of ['GET /analytics/summary','POST /sdk/catalog/sync','GET /sdk/catalog','POST /sdk/garments','GET /sdk/garments']) overrides.delete(key);
  assert.equal(await page.evaluate(async()=> (await fetch('/api/dashboard/session',{method:'DELETE'})).status),200);
  await go('/auth/forgot-password');await page.getByLabel('Work email',{exact:true}).fill('merchant@fixture.invalid');await page.getByRole('button',{name:'Send reset code',exact:true}).click();await page.locator('#reset-feedback').filter({hasText:'If an account exists'}).waitFor();
  await page.getByLabel('Reset code',{exact:true}).fill('123456');await page.getByLabel('New password',{exact:true}).fill('Synthetic-Fixture-123!');overrides.set('/auth/password-reset/confirm',{status:400,body:{error:'INVALID_OR_EXPIRED_OTP'}});await page.getByRole('button',{name:'Reset password',exact:true}).click();await page.locator('#reset-feedback[role="alert"]').filter({hasText:'invalid or has expired'}).waitFor();await scan('/auth/forgot-password [invalid code]');overrides.delete('/auth/password-reset/confirm');
  pass('Password recovery gives a neutral account-existence response and identifies an invalid reset code');
  await go('/auth/login');await page.getByLabel('Email',{exact:true}).fill('merchant@fixture.invalid');await page.getByLabel('Password',{exact:true}).fill('synthetic-fixture-password');await page.getByLabel('Password',{exact:true}).focus();await page.keyboard.press('Tab');assert.equal(await page.getByRole('button',{name:'Show password',exact:true}).evaluate(el=>el===document.activeElement),true);await page.keyboard.press('Enter');assert.equal(await page.getByLabel('Password',{exact:true}).getAttribute('type'),'text');await page.keyboard.press('Enter');
  await page.getByRole('button',{name:'Cookie preferences',exact:true}).focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>document.activeElement?.id==='privacy-preferences-heading');await scan('/auth/login [cookie preferences]');await page.getByRole('button',{name:'Reject optional',exact:true}).focus();await page.keyboard.press('Enter');assert.equal(await page.getByRole('button',{name:'Cookie preferences',exact:true}).evaluate(el=>el===document.activeElement),true);
  await go('/');await page.getByRole('button',{name:'Open support assistant',exact:true}).focus();await page.keyboard.press('Enter');await page.getByRole('dialog').waitFor();await scan('/auth/login [support dialog]');await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});assert.equal(await page.getByRole('button',{name:'Open support assistant',exact:true}).evaluate(el=>el===document.activeElement),true);
  pass('Keyboard operates password visibility, cookie choices and support dialog; focus returns after closing');
  loginStatus=200;
  await verifyMerchantSignIn();
  assert.equal(await page.evaluate(async () => (await fetch('/api/dashboard/session', {method:'DELETE'})).status), 200);
  await go('/auth/login');await page.getByLabel('Email',{exact:true}).fill('merchant@fixture.invalid');await page.getByLabel('Password',{exact:true}).fill('synthetic-fixture-password');
  loginStatus=200;loginError='INVALID_CREDENTIALS';await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.waitForURL('**/onboarding');
  for(const route of ['/onboarding','/dashboard','/settings','/subscription','/sdk-install','/shopify/connect']){
    await go(route);
    await page.locator('h1').first().waitFor();
    if (['/onboarding','/dashboard','/sdk-install','/shopify/connect'].includes(route)) await verifyShopifyCopy(route,true);
    await scan(route);
    assert.equal(new URL(page.url()).pathname,route,'Unexpected merchant redirect');
  }
  pass('Genuine encrypted BFF session opens every merchant page; SDK install does not require exposing its key');
  const followSetupLink = async (name, path) => {
    await page.getByRole('link',{name,exact:true}).click();
    await page.waitForURL(origin+path);
    if (path.includes('#')) await page.locator('#'+path.split('#')[1]).waitFor();
  };
  const linkAttempts = countCalls('POST','/shopify/link');
  await followSetupLink('Open Shopify setup','/sdk-install');
  await followSetupLink('Add one product','/onboarding');
  await followSetupLink('Import a CSV in the dashboard','/dashboard#catalog-import');
  await followSetupLink('Shopify connection guide','/shopify/connect');
  await page.getByRole('heading',{name:'How to connect Shopify'}).waitFor();
  await go('/shopify/connect?error=SHOPIFY_LINK_EXPIRED');
  await page.getByText(/This secure connection link has expired/).waitFor();
  await followSetupLink('Open Shopify setup','/sdk-install');
  assert.equal(countCalls('POST','/shopify/link'),linkAttempts);
  pass('Shopify guide, manual upload, CSV anchor and expired-link recovery navigate without linking a store');
  await go('/dashboard');
  await page.getByText('Do not upload these',{exact:true}).waitFor();
  assert.ok(await page.getByText(notice).count() >= 2);
  const csv = families.map(([garmentType,category])=>({productId:'sku-'+garmentType,productName:category,category,garmentType}));
  overrides.set('POST /sdk/catalog/sync',{body:{items:csv,skipped:[]}});
  await page.getByLabel('Catalog CSV file').setInputFiles({name:'items.csv',mimeType:'text/csv',
    buffer:Buffer.from(['productId,productName,category,garmentType',...csv.map(item=>Object.values(item).join(','))].join('\n'))});
  const imported=postTo('catalog/sync');
  await page.getByRole('button',{name:'Run Catalog Discovery'}).click();
  assert.deepEqual((await imported).request().postDataJSON().items,csv);
  for (const [family,category,size] of families) {
    const item={garmentId:'photo-'+family,garmentType:family,status:'pending',cacheKey:'fixture'};
    for (const bulk of [false,true]) {
      const target=bulk?'garments/bulk':'garments';
      overrides.set('POST /sdk/'+target,{upload:{family,category},body:bulk?{items:[item]}:item});
      await selectSubtype(family,category,size,bulk?'Bulk garment type':'Garment type',bulk?'Bulk garment category':'Garment category');
      await page.getByLabel(bulk?'Garment photos for bulk upload':'Garment photo',{exact:true}).setInputFiles(testPhoto);
      const posted=postTo(target);
      await page.getByRole('button',{name:bulk?'Validate and Upload Garments':'Upload',exact:true}).click();
      assert.equal((await posted).status(),200);
    }
  }
  for(const key of ['POST /sdk/catalog/sync','POST /sdk/garments','POST /sdk/garments/bulk']) overrides.delete(key);
  pass('Dashboard sends three families through CSV, single and bulk uploads with matching subcategories');
  for (const route of ['/dashboard', '/settings']) {
    await go(route);
    await page.getByText(summary.customerId, {exact:true}).waitFor();
    // Capture the value without changing the operator's actual clipboard.
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: {writeText: async value => { document.body.dataset.copiedCustomerId = value; }}
    }));
    await page.getByRole('button', {name:'Copy customer ID'}).click();
    await page.getByRole('status').filter({hasText:'Customer ID copied.'}).waitFor();
    assert.equal(await page.locator('body').getAttribute('data-copied-customer-id'), summary.customerId);
  }
  pass('Merchant can find and copy the same customer ID on the dashboard and account profile');
  overrides.set('GET /analytics/summary',{body:{...summary,planType:'api_metered',planName:'Developer API',quota:0,quotaRemaining:0}});
  overrides.set('GET /analytics/developer-keys',{body:{
    currency:'INR',wallet:{available:99200,held:800},suspended:false,postpaidStatus:'AUTOPAY_REQUIRED',
    keys:[{id:51,fundingMode:'prepaid',monthlyLimitMinor:4000,spentMinor:1600,heldMinor:800,remainingMinor:1600,deliveryPausedAt:null}]
  }});
  await go('/settings');
  await page.getByText(/₹16 spent.*₹8 reserved.*₹16 left/).waitFor({timeout:5000});
  assert.equal(await page.getByText('Plan limit reached',{exact:true}).count(),0);
  overrides.delete('GET /analytics/developer-keys');
  overrides.delete('GET /analytics/summary');
  pass('Metered accounts show spent, reserved and available key budgets without a subscription quota warning');
  overrides.set('GET /auth/terms',{body:{accepted:false,...terms}});await go('/auth/terms');await page.getByRole('checkbox').check();overrides.set('POST /auth/terms',{status:503,body:{error:'TERMS_ACCEPTANCE_UNAVAILABLE'}});await page.getByRole('button',{name:'Accept terms and continue',exact:true}).click();await page.locator('#terms-feedback[role="alert"]').filter({hasText:'could not confirm'}).waitFor();assert.ok(!await page.locator('#terms-feedback').innerText().then(s=>s.includes('not saved')));await scan('/auth/terms [acceptance unavailable]');
  overrides.delete('POST /auth/terms');await page.getByRole('button',{name:'Check again',exact:true}).click();await page.getByRole('checkbox').check();overrides.delete('GET /auth/terms');await page.getByRole('button',{name:'Accept terms and continue',exact:true}).click();await page.waitForURL('**/onboarding');
  pass('Uncertain terms acceptance requires a state recheck; confirmed acceptance resumes onboarding');
  await go('/onboarding');
  await page.getByRole('link',{name:'Open Shopify setup'}).click();
  await page.getByText('Synthetic Store is connected').waitFor();
  assert.equal(await page.locator('pre').count(),0);
  overrides.set('/shopify/status',{body:{enabled:false,installation:null}});
  await go('/sdk-install');
  await page.getByRole('heading',{name:'Shopify setup is currently unavailable'}).waitFor();
  assert.equal(await page.getByRole('link',{name:'Install on Shopify'}).count(),0);
  await page.getByRole('link',{name:'Back to onboarding'}).click();
  await page.waitForURL('**/onboarding');
  pass('Disabled Shopify offers help and a return to onboarding without an install action');
  overrides.set('/shopify/status',{body:{installation:null}});
  await go('/shopify/connect?connected=1');
  await page.getByRole('link',{name:'Request Shopify setup'}).waitFor();
  assert.equal(new URL(page.url()).pathname,'/sdk-install');
  overrides.delete('/shopify/status');
  overrides.set('POST /shopify/link-preview',{body:{shopDomain:'fixture.myshopify.com'}});
  overrides.set('POST /shopify/link',{body:{ok:true,sync:{status:'pending'}}});
  const beforeLink=countCalls('POST','/shopify/sync');
  overrides.set('/shopify/status',{body:{installation:{id:1,shopDomain:'fixture.myshopify.com',shopName:'Synthetic Store',status:'active',lastSyncedAt:null}}});
  await go('/shopify/connect?installation=1&token=synthetic-fixture');
  await verifyShopifyCopy('/shopify/connect [confirm]',true);
  await scan('/shopify/connect [confirm]');
  await page.getByRole('button',{name:'Connect this store to my workspace'}).click();
  await page.waitForURL(origin+'/sdk-install');
  await page.getByText('Synthetic Store is connected').waitFor();
  await page.reload();
  await page.getByText('Synthetic Store is connected').waitFor();
  await page.getByRole('status').filter({hasText:'sync request is pending'}).waitFor();
  assert.equal(countCalls('POST','/shopify/sync'),beforeLink);
  overrides.delete('/shopify/status');
  overrides.delete('POST /shopify/link-preview');
  overrides.delete('POST /shopify/link');
  await page.getByRole('button',{name:'HTML',exact:true}).click();
  await page.getByRole('heading',{name:'HTML store setup'}).waitFor();
  assert.equal(await page.getByRole('link',{name:'Request Shopify setup'}).count(),0);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('fixture-denied');}}}));await page.getByRole('button',{name:'Copy snippet',exact:true}).click();await page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({hasText:'copy it manually'}).waitFor();
  pass('Shopify onboarding opens a no-code setup, and a stale connection bookmark checks the actual store');
  pass('Clipboard refusal is visible and gives a manual-copy recovery path');
  await page.getByRole('button',{name:'WooCommerce',exact:true}).click();
  await page.getByText(/Register the shortcode below/).waitFor();
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.fixtureClipboard=text;}}}));
  await page.getByRole('button',{name:'Copy WooCommerce setup for my agent'}).click();
  const wooHandoff = await page.evaluate(()=>window.fixtureClipboard);
  assert.ok(wooHandoff.includes('register_rest_route') && wooHandoff.includes('[drapixai_tryon]') && wooHandoff.includes('privately on the server'));
  await page.getByRole('button',{name:'React',exact:true}).click();
  await page.getByRole('heading',{name:'React store setup'}).waitFor();
  await page.setViewportSize({width:320,height:800});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.setViewportSize({width:1440,height:1000});

  const connected={id:18,shopName:'Synthetic Store',shopDomain:'fixture.myshopify.com',status:'active',lastSyncedAt:null};
  const synced={...connected,lastSyncedAt:'2026-01-01T12:00:00Z',lastSyncStatus:'SYNCED_2_SKIPPED_0'};
  const syncCalls=()=>countCalls('POST','/shopify/sync');
  const prepareCalls=()=>countCalls('POST','/shopify/prepare');
  const refreshStore=page.getByRole('button',{name:'Refresh product status'});
  const syncBefore=syncCalls(),prepareBefore=prepareCalls();
  overrides.set('/shopify/status',{body:{installation:{...synced,id:17}}});
  overrides.set('/shopify/preparation',{body:{counts:{catalog_only:2},failures:[]}});
  await go('/sdk-install');
  await page.getByText(/2 products saved without photo preparation/).waitFor();
  assert.equal(await page.getByRole('button',{name:'Prepare next batch'}).count(),0);
  await scan('/sdk-install [catalog only]');
  assert.equal(prepareCalls(),prepareBefore);
  overrides.delete('/shopify/preparation');
  pass('Catalog-only Shopify products are listed without preparing or publishing them');
  overrides.set('/shopify/status',{body:{installation:connected}});
  await go('/sdk-install');
  await page.getByRole('status').filter({hasText:'sync request is pending'}).waitFor();
  assert.ok(!await page.locator('body').innerText().then(s=>s.includes('Sync complete: 0')));
  await scan('/sdk-install [first sync pending]');
  assert.equal(syncCalls(),syncBefore+1);
  pass('First connection requests one sync and shows HTTP 202 as pending without fabricating a completed count');

  overrides.set('/shopify/status',{body:{installation:synced}});
  overrides.set('/shopify/preparation',{body:{counts:{queued:2},failures:[]}});
  const preparation=page.waitForRequest(r=>r.url().endsWith('/shopify/prepare') && r.method()==='POST');
  assert.deepEqual((await preparation).postDataJSON(),{limit:5});
  await page.getByText('Preparation is paused. Your photos remain queued.').waitFor();
  await page.reload();
  await page.getByRole('heading',{name:'Prepare your first products'}).waitFor();
  await refreshStore.click();
  await page.getByRole('button',{name:'Prepare next batch'}).click();
  await page.getByText('Preparation is paused. Your photos remain queued.').waitFor();
  assert.equal(syncCalls(),syncBefore+1);
  assert.equal(prepareCalls(),prepareBefore+2,'One auto-prepare plus one manual retry');
  pass('Sync completion prepares up to five tops once. Paused preparation, reload and refresh do not repeat the POST. Manual retry works.');

  overrides.set('/shopify/status',{body:{installation:{...synced,id:19}}});
  overrides.set('/shopify/preparation',{body:{counts:{queued:2},paused:true}});
  await go('/sdk-install');
  await page.getByRole('heading',{name:'Photo preparation is paused'}).waitFor();
  assert.ok(await page.getByRole('button',{name:'Prepare next batch'}).isDisabled());
  overrides.set('/shopify/preparation',{body:{counts:{queued:2,processing:1,retry:1}}});
  await refreshStore.click();
  await page.getByRole('status').filter({hasText:'2 in progress'}).waitFor();
  await page.clock.fastForward(61_000);
  await page.getByRole('status').filter({hasText:'Automatic checks have ended'}).waitFor();
  const reads=countCalls('GET','/shopify/status');
  await page.clock.fastForward(9000);
  assert.equal(countCalls('GET','/shopify/status'),reads);
  assert.equal(prepareCalls(),prepareBefore+2);
  pass('Paused and busy catalogs suppress automatic preparation. Status polling ends after a minute.');

  overrides.set('/shopify/status',{body:{installation:{...connected,id:20}}});
  overrides.set('/shopify/preparation',{body:{counts:{}}});
  overrides.set('POST /shopify/sync',{status:503,body:{error:'SHOPIFY_SYNC_FAILED'}});
  await go('/sdk-install');
  await page.getByRole('alert').filter({hasText:/sync|unavailable/i}).waitFor();
  await page.reload();
  await page.getByRole('button',{name:'Sync now'}).waitFor();
  assert.equal(syncCalls(),syncBefore+2);
  overrides.delete('POST /shopify/sync');
  await page.getByRole('button',{name:'Sync now'}).click();
  await page.getByRole('status').filter({hasText:'sync request is pending'}).waitFor();
  assert.equal(syncCalls(),syncBefore+3);
  pass('Shopify sync errors never cause automatic retries and merchants can still retry manually');
  overrides.set('/shopify/status',{body:{installation:{...synced,id:20}}});
  overrides.set('/shopify/preparation',{body:{counts:{review_required:1},failures:[]}});
  await page.getByRole('button',{name:'Refresh product status'}).click();
  await page.getByRole('link',{name:'View product reviews'}).waitFor();
  overrides.set('/shopify/preparation',{body:{counts:{ready:1},failures:[]}});
  await page.getByRole('button',{name:'Refresh product status'}).click();
  await page.getByRole('link',{name:'Continue product setup'}).waitFor();
  overrides.set('/analytics/summary',{body:{...summary, storeVerified:true, deliveredSetupResults:[{garmentId:'fixture-image',productId:'fixture-top',reviewed:true}], approvedTryOnResultCount:1, warningFreeTryOnCount:1, recentRenders:[{status:'complete',productId:'fixture-top'}]}});
  overrides.set('/sdk/garments',{body:{items:[{garmentId:'fixture-image', confirmedProductId:'fixture-top', status:'ready', cacheKey:'fixture-cache',garmentType:'upper'}]}});
  await page.getByRole('button',{name:'Refresh product status'}).click();
  await page.getByRole('heading',{name:'Preview the try-on button'}).waitFor();
  await page.getByText('Add block → Apps → DrapixAI Try-On').waitFor();
  for(const path of ['/analytics/summary','/sdk/garments','/shopify/preparation','/shopify/status']) overrides.delete(path);
  pass('Shopify guides pending preparation, review, private preview, and theme placement from saved product state');
  overrides.set('/analytics/summary',{status:503,body:{error:'SYNTHETIC_PRIVATE_DATABASE_DETAILS'}});
  for(const route of ['/dashboard','/settings','/subscription','/sdk-install']){await go(route);if(route==='/sdk-install'){await page.getByText('Synthetic Store is connected').waitFor();await page.getByRole('button',{name:'HTML',exact:true}).click();}await page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({hasText:/unavailable|could not/i}).waitFor();assert.ok(!page.url().includes('/auth/login'));await scan(route+' [outage]');}
  overrides.delete('/analytics/summary');
  pass('Account data outages show recoverable errors without false logout or endless loading');
  await go('/settings');overrides.set('POST /account/profile',{status:500,body:{error:'SYNTHETIC_PRIVATE_DATABASE_DETAILS',message:'postgresql://synthetic-private-details'}});
  await page.getByRole('button',{name:'Save Profile Details',exact:true}).click();await page.locator('[role="alert"]:not(#__next-route-announcer__)').waitFor();assert.ok(!await page.locator('body').innerText().then(s=>s.includes('SYNTHETIC_PRIVATE')||s.includes('postgresql://')));
  overrides.delete('POST /account/profile');await page.getByRole('button',{name:'Save Profile Details',exact:true}).click();await page.getByRole('status').filter({hasText:'Profile settings updated'}).waitFor();
  pass('Profile failures do not expose server details; a real successful response shows success');
  const profileRoute=origin+'/api/dashboard/proxy/account/profile';await page.route(profileRoute,route=>route.request().method()==='POST'?route.abort('failed'):route.continue());await page.getByRole('button',{name:'Save Profile Details',exact:true}).click();await page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({hasText:/could not|Unable|connect/}).waitFor();await page.unroute(profileRoute);
  pass('A failed browser connection shows an error without a false saved confirmation');

  await page.route(origin+'/api/dashboard/session',route=>route.request().method()==='DELETE'?route.abort('failed'):route.continue());await page.getByRole('button',{name:'Sign out',exact:true}).click();await page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({hasText:'could not confirm sign-out'}).waitFor();assert.equal(new URL(page.url()).pathname,'/settings');await page.unroute(origin+'/api/dashboard/session');
  pass('Failed sign-out is reported and does not silently send the merchant to the homepage');
  overrides.set('/analytics/summary',{raw:'<html>SYNTHETIC_PRIVATE_DETAILS</html>'});await go('/dashboard');await page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({hasText:'unexpected response'}).waitFor();assert.ok(!await page.locator('body').innerText().then(s=>s.includes('SYNTHETIC_PRIVATE')));overrides.delete('/analytics/summary');
  pass('Malformed successful HTTP data becomes a safe recovery screen rather than a false dashboard');
  overrides.set('/ready',{status:500,body:{status:'ready',checks:{database:true,redis:true,ai:{status:'ready'}}}});await go('/status');await page.getByRole('heading',{name:'One or more services need attention',exact:true}).waitFor();const health=await page.evaluate(async()=>await(await fetch('/api/ready')).json());assert.equal(health.services.api,false);assert.equal(health.services.ai,false);overrides.delete('/ready');
  overrides.set('/ready',{status:200,body:{status:'ready',checks:{database:true,redis:true,ai:false,inferenceEnabled:false}}});
  await scan('/status [degraded]');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByRole('heading', { name: 'All checked services operational', exact: true }).waitFor();
  await scan('/status [operational]');
  const paused=await page.evaluate(async()=>{const res=await fetch('/api/ready');return {status:res.status,body:await res.json()};});
  assert.equal(paused.status,200);assert.equal(paused.body.inferenceDisabled,true);assert.equal(paused.body.services.ai,false);
  overrides.set('/ready',{status:503,body:{status:'not_ready',checks:{database:false,redis:true,ai:false,inferenceEnabled:false}}});
  assert.equal(await page.evaluate(async()=>(await fetch('/api/ready')).status),503);
  const probeStart=requests.length;
  const liveProbe=await page.evaluate(async()=>{const res=await fetch('/api/health');return {status:res.status,body:await res.json()};});
  assert.deepEqual(liveProbe,{status:200,body:{status:'ok'}});
  assert.deepEqual(requests.slice(probeStart).filter(r=>['/ready','/health'].includes(r.path)).map(r=>r.path),['/health']);
  overrides.delete('/ready');pass('Paused inference preserves healthy CPU readiness and still reports dependency failures');
  ready=false;await go('/demo');await page.getByRole('status').filter({hasText:'Generation is offline'}).waitFor();await page.locator('label:has-text("Person image") input[type="file"]:visible').setInputFiles({name:'synthetic.txt',mimeType:'text/plain',buffer:Buffer.from('synthetic invalid image')});await page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({hasText:'JPEG, PNG, or WebP'}).waitFor();await page.getByRole('checkbox').check();assert.equal(await page.getByRole('button',{name:'Try-on unavailable',exact:true}).isDisabled(),true);assert.equal(requests.filter(r=>r.path==='/demo/tryon').length,0);await scan('/demo [unavailable and invalid file]');ready=true;
  pass('An HTTP 500 readiness body cannot claim healthy service; unavailable demo and invalid files send no generation request');
  await page.evaluate(()=>localStorage.setItem('drapixai-theme','dark'));overrides.set('/account/profile',{body:{...profile,themePreference:'dark'}});
  for(const route of ['/dashboard','/settings','/subscription','/sdk-install']){await go(route);await page.locator('h1').first().waitFor();await scan(route+' [dark]');}overrides.delete('/account/profile');await page.evaluate(()=>localStorage.setItem('drapixai-theme','light'));
  pass('Merchant pages scanned with the supported dark theme');
    termsDown=true;const unavailable=await page.goto(origin+'/settings');assert.equal(unavailable.status(),503);await page.getByRole('heading',{name:'Account access is temporarily unavailable'}).waitFor();await scan('/settings [access check unavailable]');termsDown=false;
  pass('Protected-route access-check outage has accessible HTTP 503 recovery links, not a credentials failure');
  await verifyAdminSignIn();
  await scan('/admin');
  const lookup = page.getByRole('region', { name: 'Customer lookup' });
  const lookupPath = '/admin/customers/lookup';
  overrides.set('POST ' + lookupPath, {body: {
    customerId: summary.customerId, companyName: summary.companyName, email: summary.email,
    mobileNumber: null, planName: starter.name, active: true, subscriptionStatus: 'active', validUntil: '2027-01-10T00:00:00Z',
  }});
  const lookupRequest = page.waitForRequest(req => req.url() === origin + '/api/admin/proxy/customers/lookup' && req.method() === 'POST');
  await lookup.getByLabel('Customer ID').fill(summary.customerId);
  await lookup.getByRole('button', {name: 'Find customer'}).click();
  assert.deepEqual((await lookupRequest).postDataJSON(), {customerId: summary.customerId});
  await lookup.getByText(summary.companyName, {exact:true}).waitFor();
  await lookup.getByText(starter.name, {exact:true}).waitFor();
  overrides.set('POST ' + lookupPath, {status:404, body:{error:'CUSTOMER_NOT_FOUND'}});
  await lookup.getByLabel('Customer ID').fill('DPX-0000000000000000');
  await lookup.getByRole('button', {name:'Find customer'}).click();
  await lookup.getByText('No merchant has that customer ID.').waitFor();
  assert.equal(await lookup.getByText(summary.email, {exact:true}).count(), 0);
  overrides.delete('POST ' + lookupPath);
  pass('Support can look up one customer by ID and a subsequent miss clears that customer’s details');
  overrides.set('/admin/overview',{status:503,body:{error:'SYNTHETIC_PRIVATE_DATABASE_DETAILS'}});await go('/admin');await page.locator('[role="alert"]:not(#__next-route-announcer__)').waitFor();assert.ok(!page.url().includes('/admin-access'));await scan('/admin [outage]');overrides.delete('/admin/overview');
  pass('Administrator data outages retain the account boundary and display a retry path');
  // Use an independent signed-out context to verify every protected return target.
  const signedOut=await browser.newContext();
  try {
    for (const path of protectedRoutes) {
      const response=await signedOut.request.get(origin+path,{maxRedirects:0});
      assert.ok([302,307].includes(response.status()),path+' did not require sign-in');
      const destination=new URL(response.headers().location,origin);
      assert.equal(destination.origin,origin);
      assert.equal(destination.pathname,'/auth/login');
      assert.equal(destination.searchParams.get('next'),path);
    }
  } finally { await signedOut.close(); }
  pass('Every protected merchant link returns through local sign-in to its exact destination');
  report.zoom = [];
  await page.setViewportSize({width:1440,height:1000});
  for (const route of [...publicRoutes, '/dashboard', '/settings', '/subscription', '/sdk-install', '/onboarding', '/shopify/connect', '/admin']) {
    await go(route);
    await page.waitForLoadState('load');
    if (route === '/dashboard') await page.getByText(summary.customerId,{exact:true}).waitFor();
    // Wait for the browser's actual zoom transition. The test clock can
    // advance animation frames before the compositor updates the layout.
    await page.evaluate(() => { document.documentElement.style.zoom = '200%'; });
    await page.waitForFunction(() => Number(getComputedStyle(document.documentElement).zoom) === 2, null, { timeout: 5000 });
    const dimensions = await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return {width:document.documentElement.scrollWidth,viewport:innerWidth,zoom:getComputedStyle(document.documentElement).zoom};
    });
    report.zoom.push({route,...dimensions});
    await collectLinks();
  }
  assert.deepEqual(report.zoom.filter(r=>Number(r.zoom)!==2 || r.width>r.viewport+1), [], 'Review 200% zoom overflow');
  pass('All reviewed routes measured at 200% CSS zoom');
  for(const route of [...publicRoutes,'/onboarding','/dashboard','/settings','/subscription','/sdk-install','/shopify/connect','/admin']){await page.setViewportSize({width:320,height:800});await go(route);const width=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll('body *')].filter(el=>el.getBoundingClientRect().right>innerWidth+1&&!el.closest('pre,nav')).slice(0,12).map(el=>({tag:el.tagName,class:el.className,text:el.textContent?.slice(0,80),right:el.getBoundingClientRect().right}))}));report.reflow.push({route,...width});}
  pass('All reviewed routes measured at 320px reflow');
  const broken = [];
  const guides = checkMerchantGuideLinks(root);
  for (const route of guides.routes) {
    const { pathname: to, hash } = new URL(route,origin);
    assert.ok(anchors.has(to) && (!hash || anchors.get(to).has(hash.slice(1))), 'Broken merchant guide route ' + route);
  }
  report.merchantGuides = guides;
  pass(`Checked ${guides.checked} links including ${guides.anchors} anchors and ${guides.routes.length} website targets in ${guides.guides} Markdown guides`);
  for (const [label,{to,hash}] of internalLinks) {
    if (to.startsWith('/_next/static/media/') && !hash) {
      const asset = await context.request.get(origin+to,{maxRedirects:0});
      if (asset.status() !== 200 || !asset.headers()['content-type']?.startsWith('image/')) broken.push(label);
      continue;
    }
    if (!anchors.has(to) || (hash && !anchors.get(to).has(decodeURIComponent(hash.slice(1))))) broken.push(label);
  }
  report.links = {checked:internalLinks.size,anchors:[...internalLinks.values()].filter(link=>link.hash).length,broken};
  assert.deepEqual(broken,[],'Broken internal links or anchors');
  pass(`Checked ${report.links.checked} internal links, including ${report.links.anchors} anchor links`);
  await go('/settings');await page.screenshot({path:path.join(out,'settings-mobile.png'),fullPage:true});await page.setViewportSize({width:1440,height:1000});await go('/auth/login');await page.screenshot({path:path.join(out,'login-desktop.png'),fullPage:true});
  assert.equal(report.accessibility.flatMap(r=>r.violations).length,0,'Accessibility violations need review');assert.equal(report.reflow.filter(r=>r.document>r.viewport).length,0,'Horizontal page overflow needs review');assert.deepEqual(report.externalRequestsBlocked,[]);assert.deepEqual(report.errors,[]);

  const sessionCall = (role, method, body) => page.evaluate(async ({role,method,body}) => {
    const response = await fetch('/api/'+role+'/session', {method, headers:{'Content-Type':'application/json'}, body:body===undefined?undefined:JSON.stringify(body)});
    return response.status;
  }, {role,method,body});
  assert.equal(await sessionCall('dashboard','POST',{apiKey:42}),400);
  for (const role of ['admin','dashboard']) {
    assert.equal(await sessionCall(role,'POST',{password:'x'.repeat(9000)}),413);
  }
  overrides.set('/analytics/identity',{status:503,body:{error:'UNAVAILABLE'}});
  assert.equal(await sessionCall('dashboard','POST',{apiKey:'synthetic-direct'}),503);
  overrides.delete('/analytics/identity');
  for (const role of ['admin','dashboard']) {
    overrides.set('/auth/logout',{status:503,body:{error:'UNAVAILABLE'}});
    assert.equal(await sessionCall(role,'DELETE'),503);
    const saved = await context.cookies();
    assert.ok(saved.some(c=>c.name.endsWith(role+'_revocation') && c.httpOnly));
    assert.ok(!saved.some(c=>c.name.endsWith(role+'_session')));
    overrides.delete('/auth/logout');
    assert.equal(await sessionCall(role,'DELETE'),200);
    assert.ok(!(await context.cookies()).some(c=>c.name.endsWith(role+'_revocation')));
  }
  pass('Both session routes bound request size, retain a logout-only retry after upstream failure and confirm revocation on retry');
};
try {
  await run();
  report.passed=true;
}catch(error){report.failure=error.message;process.exitCode=1;if(page){report.pendingRequests=[...pending].map(r=>new URL(r.url()).pathname);report.lastText=await page.locator('body').innerText().catch(()=>null);await page.screenshot({path:path.join(out,'failure.png'),fullPage:true}).catch(()=>undefined);}}
finally{
  if(browser)await browser.close();
  fs.writeFileSync(path.join(out,'server.log'),serverLog);
  if(next&&next.exitCode===null){next.kill();await Promise.race([new Promise(r=>next.once('exit',r)),delay(5000)]);}
  api.closeAllConnections();await new Promise(r=>api.close(r));
  for(const[name,bytes]of before){const file=path.join(web,name);if(generated&&fs.readFileSync(file).equals(generated.get(name)))fs.writeFileSync(file,bytes);}
  const websiteSources=[];const inventory=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory())inventory(file);else if(/\.(tsx?|css)$/.test(file))websiteSources.push(path.relative(root,file).replaceAll('\\','/'));}};inventory(path.join(web,'app'));
  for(const file of ['scripts/verify-website-experience.mjs','scripts/measure-website-speed.mjs','scripts/lib/merchant-guide-links.mjs',...merchantGuides,...websiteSources,'apps/api/src/lib/launch-offers.json','apps/api/src/lib/public-plan-catalog.json','apps/api/src/lib/product-catalog.ts','apps/web/proxy.ts','apps/web/next.config.js','apps/web/package.json','apps/web/package-lock.json','apps/api/src/legal/terms-metadata.json'])if(fs.existsSync(path.join(root,file)))report.sourceSha256[file]=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex');
  report.completedAt=new Date().toISOString();fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,auditedStates:report.accessibility.length,violations:report.accessibility.flatMap(r=>r.violations).length,evidence:path.relative(root,path.join(out,'report.json')),failure:report.failure}));
}
