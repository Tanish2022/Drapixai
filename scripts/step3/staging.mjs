import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';
import { authenticateReceipt, checkOperatorKeys, eligibleSku } from './qualification-auth.mjs';
import { execFileSync } from 'node:child_process';
import { check, checkProfile, checkQuality, checkSafety, digest, garmentType, sha } from './core.mjs';
import { browserAdapter } from './speed.mjs';
import { privateFile, repo, takeExecution, validWindow } from './bindings.mjs';
import { websiteRoutes } from '../lib/website-routes.mjs';

const require=createRequire(import.meta.url);
const web='https://staging.drapixai.com';
const api='https://staging-api.drapixai.com';
const routes=new Set(['/health','/v1/tokens','/v1/tryons','/sdk/storefront-token']);
const cap=12*1024*1024;

// Restrict HTTP targets before attaching credentials. No operator-supplied URL,
// live origin, redirect, cookie jar, unbounded body or transparent retries.
export async function http(path,opts={},transport) {
  check(typeof transport==='function','HTTP_TRANSPORT');
  check(routes.has(path) || path==='/api/health' || path==='/sdk.js','STAGING_ORIGIN');
  const url=(routes.has(path)?api:web)+path;
  const {authorization,json,form,signal}=opts;
  check((!authorization && !json && !form) === ['/health','/api/health','/sdk.js'].includes(path),'HTTP_METHOD');
  const response=await transport(url,{
    signal:AbortSignal.any([AbortSignal.timeout(12000),...(signal?[signal]:[])]),
    cache:'no-store',redirect:'error',credentials:'omit',method:authorization?'POST':'GET',
    headers:{...(authorization?{authorization:'Bearer '+authorization}:{}),
      ...(json?{'content-type':'application/json'}:{}),
      ...(form?{'idempotency-key':randomUUID(),'x-drapixai-eligibility':'adult'}:{})},
    body:json?JSON.stringify(json):form,
  });
  check(!response.redirected && response.url===url && response.status===200,'STAGING_HTTP');
  const headers=response.headers;
  const chunks=[];
  let size=0;
  for await (const chunk of response.body) {
    size+=chunk.length;
    check(size<=(form?cap:1048576),'HTTP_SIZE');
    chunks.push(chunk);
  }
  const bytes=Buffer.concat(chunks);
  if(form || path==='/sdk.js')return {bytes,headers};
  check(headers.get('content-type')?.split(';')[0]==='application/json','CONTENT_TYPE');
  return {body:JSON.parse(bytes),headers};
}
const request=(path,options)=>http(path,options,fetch);

function readPrivate(path) {
  return JSON.parse(privateFile(path).toString('utf8'));
}

export function sessionState(s) {
  check(s.origins?.length===0 && s.cookies?.length>0 && s.cookies.every(cookie=>
    cookie.domain==='staging.drapixai.com' && cookie.secure===true &&
    (cookie.expires===-1 || cookie.expires>Date.now()/1000)),'STAGING_SESSION');
  return s;
}

function speedConfig(c) {
  const states={merchant:sessionState(readPrivate(c.merchantState)),admin:sessionState(readPrivate(c.adminState))};
  check(sha(JSON.stringify(states.merchant))!==sha(JSON.stringify(states.admin)),'ROLE');
  check(websiteRoutes.every(r=>typeof c.selectors?.[r]==='string' && c.selectors[r].trim()),'READINESS');
  return {states,readySelector:r=>c.selectors[r],slow:{mbps:2,cpu:4,latencyMs:150}};
}
function parityConfig({scope,config:c,pairs}) {
  const enabled=Object.entries(scope.fineTunedPackageSha256).filter(([,pin])=>pin);
  const keys=readPrivate(c.serverKeys);
  checkOperatorKeys(c,scope,keys);
  for(const [cell] of enabled) {
    const mode=cell.endsWith('-hd')?'hd':'standard';
    check(typeof keys[mode]==='string' && /^dpx_[\w-]{43}$/.test(keys[mode]),'SANDBOX_KEY');
    const ids=pairs.filter(row=>cell===row.family+'-'+mode).map(row=>c.productIds?.[row.case_hash]);
    check(ids.length===50 && new Set(ids).size===50 && ids.every(eligibleSku),'APPROVED_SKUS');
  }
  return keys;
}

export async function preflight(plan) {
  check(!process.env.DEBUG && !process.env.PWDEBUG && !process.env.NODE_DEBUG,'DEBUG');
  require.resolve('playwright');
  if(plan.task==='speed')speedConfig(plan.config);
  else {
    require.resolve('../../apps/api/node_modules/sharp');
    parityConfig(plan);
  }
}

export function sdkGarmentOptions(family) {
  return {garmentType:garmentType(family),enableLowerBody:family==='bottoms',enableOnePiece:family==='one-piece'};
}
export function checkReceipt({bytes,headers},input,path,plan) {
  const raw=headers.get('x-drapixai-qualification-receipt');
  check(raw && /^[\w-]{1,8192}$/.test(raw) && headers.get('content-type')?.split(';')[0]==='image/png' &&
    bytes.length>0 && bytes.length<=cap && bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a','PARITY_RECEIPT');
  authenticateReceipt(headers,raw,plan.config);
  const r=JSON.parse(Buffer.from(raw,'base64url').toString('utf8'));
  check(digest(input.challenge) && r.challenge===input.challenge &&
    r.run===sha(JSON.stringify(plan.config)),'RECEIPT_BINDING');
  checkProfile(r,input.profile);
  checkSafety(r);
  checkQuality(r);
  check(r.path===path && digest(r.requestId) && r.releaseCommit===plan.commit &&
    r.imageSha256===plan.config.apiImageSha256 && r.environment==='sandbox' && r.billable===false &&
    r.cacheHit===false && r.outputSha256===sha(bytes) && r.personSha256===sha(input.person) &&
    r.garmentSha256===sha(input.garment) && r.photoType===input.photoType &&
    r.caseHash===input.caseHash && r.productId===plan.config.productIds[input.caseHash] &&
    r.preDisclosure===true && digest(r.rgbSha256),'PARITY_RECEIPT');
  return r;
}
async function pixels(response,input,path,plan,wallMs) {
  const r=checkReceipt(response,input,path,plan);
  const sharp=require('../../apps/api/node_modules/sharp');
  const {data,info}=await sharp(response.bytes,{limitInputPixels:864*1296,failOn:'warning'})
    .raw().toBuffer({resolveWithObject:true});
  check(info.channels===3 && info.width===r.width && info.height===r.height &&
    sha(data)===r.rgbSha256,'PIXELS');
  return {...r,rgb:data,bytes:response.bytes,wallMs};
}

async function direct(args,key,productId) {
  const {signal,profile:p}=args;
  const {body:auth}=await request('/v1/tokens',{signal,authorization:key,
    json:{product_ids:[productId],scopes:['api:tryon'],qualificationNonce:args.challenge}});
  check(auth.environment==='sandbox' && auth.product_ids?.length===1 && auth.product_ids[0]===productId &&
    typeof auth.access_token==='string' && auth.access_token.length>0,'SANDBOX_TOKEN');
  const form=new FormData();
  form.append('person_image',new Blob([args.person],{type:'image/png'}),'input.png');
  for(const [k,v] of Object.entries({productId,quality:p.mode,garment_type:garmentType(p.family),
    shopper_consent:'true',privacy_policy_version:'2026-10-18'}))form.append(k,v);
  return request('/v1/tryons',{signal,authorization:auth.access_token,form});
}

async function sdk(args,key,productId,browser,sdkHash) {
  const {signal,profile:p}=args;
  const {body:auth}=await request('/sdk/storefront-token',{signal,authorization:key,
    json:{productIds:[productId],channel:'web',qualificationNonce:args.challenge}});
  check(auth.productIds?.length===1 && auth.productIds[0]===productId && auth.channel==='web' &&
    typeof auth.token==='string' && auth.token.startsWith('dpxsf_'),'STOREFRONT_TOKEN');
  signal.throwIfAborted();
  const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
  const abort=()=>void context.close().catch(()=>{});
  signal.addEventListener('abort',abort,{once:true});
  try {
    signal.throwIfAborted();
    await context.route('**/*',route=>{
      const req=route.request();
      const url=new URL(req.url());
      const allowed=!req.redirectedFrom() && !url.username && !url.password &&
        ((url.origin===web && req.method()==='GET') ||
        (url.origin===api && ['/sdk/validate','/sdk/queue','/sdk/tryon','/sdk/delivery'].includes(url.pathname)
          && ['POST','OPTIONS'].includes(req.method())));
      return allowed?route.continue():route.abort();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(10000);
    const landing=await page.goto(web+'/',{waitUntil:'domcontentloaded'});
    check(landing.status()===200 && page.url()===web+'/','SDK_HOST');
    const [script]=await Promise.all([page.waitForResponse(web+'/sdk.js'),page.addScriptTag({url:web+'/sdk.js'})]);
    check(script.status()===200 && sha(await script.body())===sdkHash,'SDK_VERSION');
    await page.evaluate(async options=>{
      const div=document.createElement('div');
      div.id=options.containerId;
      document.body.prepend(div);
      await window.DrapixAI.init(options);
    },{storefrontToken:auth.token,productId,baseUrl:api,enableDownload:false,
      containerId:'step3-sdk',...sdkGarmentOptions(p.family)});
    await page.locator('#step3-sdk [data-drapix-launcher]').click();
    await page.locator('#drapix-person').setInputFiles({name:'input.png',mimeType:'image/png',buffer:args.person});
    await page.locator('#drapix-consent').check();
    const [response,delivery]=await Promise.all([
      page.waitForResponse(r=>r.url()===api+'/sdk/tryon' && r.request().method()==='POST'),
      page.waitForResponse(r=>r.url()===api+'/sdk/delivery' && r.request().method()==='POST'),
      page.locator('#drapix-run').click(),
    ]);
    check(delivery.status()===204,'SDK_DELIVERY');
    check(response.status()===200 && Number(response.headers()['content-length']||0)<=cap,'SDK_HTTP');
    await page.locator('#drapix-result').waitFor({state:'visible'});
    return {bytes:await response.body(),headers:new Headers(await response.allHeaders())};
  } finally {
    signal.removeEventListener('abort',abort);
    await context.close();
  }
}

export async function open(plan) {
  takeExecution(plan,'staging');
  await preflight(plan);
  const {config:c,task,commit}=plan;
  validWindow(c);
  const sdkHash=sha(execFileSync('git',['show',commit+':apps/web/public/sdk.js'],{cwd:repo}));
  const health=await request('/health');
  check(health.body?.status==='ok' && (await request('/api/health')).body?.status==='ok' &&
    sha((await request('/sdk.js')).bytes)===sdkHash,'STAGING_HEALTH');
  // Stock-only /sdk/tryon cannot prove paired, non-billable DRAP outputs.
  // Refuse before transmitting any key or photo until the private host attests this capability.
  if(task==='parity')check(health.headers.get('x-drapixai-private-parity')===commit+':'+c.apiImageSha256+
    ':sandbox:nonbillable:receipt-v1','PARITY_UNAVAILABLE');
  const browser=await require('playwright').chromium.launch({headless:true,
    env:{PATH:process.env.PATH,HOME:process.env.HOME,LANG:'en_US.UTF-8'}});
  const base={privateQualification:true,liveBilling:false,synthetic:false,releaseCommit:commit,
    imageSha256:c.imageSha256,apiImageSha256:c.apiImageSha256,close:()=>browser.close()};
  try {
    if(task==='speed') {
      const driver=browserAdapter({browser,...speedConfig(c)});
      return {...base,...driver,async open(group){
        validWindow(c,60000);
        return driver.open(group);
      }};
    }
    const keys=parityConfig(plan);
    const paired=path=>async args=>{
      validWindow(c,12000);
      const start=performance.now();
      const key=keys[args.profile.mode], id=c.productIds[args.caseHash];
      const input={...args,challenge:randomBytes(32).toString('hex')};
      const response=path==='sdk'?await sdk(input,key,id,browser,sdkHash):await direct(input,key,id);
      return pixels(response,input,path,plan,performance.now()-start);
    };
    return {...base,approvedManifestSha256:c.inputSha256,blindReviewComplete:c.blindReviewComplete,
      maxDeltaMs:c.maxDeltaMs,sdk:paired('sdk'),direct:paired('direct')};
  }catch(error){await browser.close();throw error;}
}
