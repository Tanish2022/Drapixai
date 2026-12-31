import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { protectedRoutes, websiteRoutes } from '../lib/website-routes.mjs';
import { check, checkCommit, clock, jsonLine, p95, readLocal, sha, table, writeNew } from './core.mjs';

export const speedHeader = 'route,role,connection,device,cache,min_visits,strictly_below_ms,min_fast_at_20,visits,fast,p95_ms';
export function routePlan() {
  return websiteRoutes.flatMap(route => {
    const role = protectedRoutes.includes(route) ? 'merchant' : route==='/admin' ? 'admin' : 'guest';
    return [['standard','desktop',1000],['standard','mobile',1000],['slow-mobile','mobile',2500]]
      .flatMap(([connection,device,ms])=>['cold','repeat'].map(cache=>({route,role,connection,device,cache,
        min_visits:'20',strictly_below_ms:String(ms),min_fast_at_20:'19',visits:'',fast:'',p95_ms:''})));
  });
}
export function loadPlan(root) {
  const rows = table(readLocal(root,'route-speed-192.csv'),speedHeader,192);
  const expected = routePlan();
  check(expected.length===192 && rows.every((r,i)=>JSON.stringify(r)===JSON.stringify(expected[i])), 'ROUTES');
  return rows;
}
export async function runSpeed({root,commit,out,adapter,time=clock,spacingMs=5000,signal}) {
  checkCommit(commit);
  const plan = loadPlan(root);
  check(Number.isSafeInteger(spacingMs) && spacingMs>=5000, 'RATE_LIMIT');
  const pageTimings=[], slowMobileTimings=[], details=[];
  const log = join(out,'website.jsonl');
  writeNew(log,jsonLine({releaseCommit:commit,spacingMs,profiles:adapter.profilesSha256}));
  check(adapter.staging===true && typeof adapter.profilesSha256==='string' &&
    /^[a-f0-9]{64}$/.test(adapter.profilesSha256),'STAGING_PROFILE');
  let next = time.now();
  for(let i=0;i<plan.length;i+=2) {
    const pair = plan.slice(i,i+2);
    const times = [[],[]];
    for(let sample=0;sample<20;sample++) {
      signal?.throwIfAborted();
      const session = await adapter.open(pair[0]);
      try {
        for(const [index,group] of pair.entries()) {
          if(time.now()<next) await time.sleep(next-time.now(),undefined,{signal});
          signal?.throwIfAborted();
          next = time.now()+spacingMs;
          const {route,role,connection,device,cache} = group;
          let observed;
          try { observed = await session.measure(group); }
          catch { observed = null; } // Missing measurements count as misses.
          const status = ['/terms/invalid','/missing-task3-page'].includes(route) ? 404 : 200;
          const ok = observed && observed.status===status && observed.destination===(route==='/tryon'?'/demo':route)
            && observed.ready===true && [observed.content,observed.fcp,observed.lcp].every(n=>Number.isFinite(n)&&n>0);
          const ms = ok ? Math.max(observed.content,observed.fcp,observed.lcp) : null;
          appendFileSync(log,jsonLine({route,role,connection,device,cache,sample,ms,lcp:ok?observed.lcp:null}));
          times[index].push(ms ?? Infinity);
          check(!observed?.throttled,'THROTTLED');
        }
      } finally { await session.close(); }
    }
    for (const [index,group] of pair.entries()) {
      const {route,device,connection,cache} = group;
      const limit = Number(group.strictly_below_ms);
      const fast = times[index].filter(t=>t<limit).length;
      const visits = times[index].length;
      const ms = p95(times[index]);
      details.push({route,device,connection,cache,visits,fast,p95Ms:Number.isFinite(ms)?ms:null});
      if(connection==='standard') pageTimings.push({route,device,cache,visits,underOneSecond:fast});
      else slowMobileTimings.push({route,cache,visits,within2500ms:fast});
    }
  }
  writeNew(join(out,'route-summary.json'),jsonLine(details));
  check(details.every(g=>g.visits===20 && g.fast>=19), 'ROUTE_SPEED');
  return {releaseCommit:commit,measuredOnStaging:true,websiteLogSha256:sha(readFileSync(log)),
    pageTimings,slowMobileTimings,standardConnectionVisits:pageTimings.reduce((s,r)=>s+r.visits,0),
    underOneSecond:pageTimings.reduce((s,r)=>s+r.underOneSecond,0)};
}

// Inject an already authorized Chromium instance and role-specific sessions. No ambient URL or auth.
export function browserAdapter({browser,states,readySelector,slow}) {
  const profiles = {
    desktop:{width:1440,height:1000,latencyMs:40,mbps:25,cpu:1},
    mobile:{width:390,height:844,latencyMs:80,mbps:10,cpu:2},
    slow:{width:390,height:844,latencyMs:slow.latencyMs,mbps:slow.mbps,cpu:slow.cpu},
  };
  check([slow.latencyMs,slow.mbps,slow.cpu].every(Number.isFinite) && slow.latencyMs>=80 &&
    slow.mbps>0 && slow.mbps<10 && slow.cpu>=2,'SLOW_PROFILE');
  const origin = 'https://staging.drapixai.com';
  return {staging:true,profilesSha256:sha(JSON.stringify(profiles)),async open({device,connection,role,route}) {
    const mobile = device==='mobile';
    const p = profiles[connection==='slow-mobile'?'slow':device];
    check(role==='guest'||states[role], 'ROLE');
    const context = await browser.newContext({viewport:{width:p.width,height:p.height},
      isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',
      storageState:role==='guest'?undefined:states[role]});
    try {
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      // CDP interception avoids disabling the browser cache for repeat navigations.
      let throttled=false;
      cdp.on('Network.responseReceived',({response})=>{
        if([429,503].includes(response.status))throttled=true;
      });
      cdp.on('Fetch.requestPaused',async ({requestId,request})=>{
        const url=new URL(request.url);
        const allowed = [origin,'https://staging-api.drapixai.com'].includes(url.origin)
          && ['GET','HEAD','OPTIONS'].includes(request.method) && !url.username && !url.password;
        await cdp.send(allowed?'Fetch.continueRequest':'Fetch.failRequest',
          allowed?{requestId}:{requestId,errorReason:'BlockedByClient'}).catch(()=>{});
      });
      await cdp.send('Fetch.enable',{patterns:[{urlPattern:'http*'}]});
      await cdp.send('Emulation.setCPUThrottlingRate',{rate:p.cpu});
      await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:p.latencyMs,
        downloadThroughput:p.mbps*125000,uploadThroughput:Math.min(5,p.mbps)*125000});
      const selector = readySelector(route,role);
      check(typeof selector==='string' && selector.length>0,'READINESS');
      await page.addInitScript(()=>{
        window.__step3Lcp=0;
        new PerformanceObserver(list=>{
          for (const e of list.getEntries()) window.__step3Lcp=e.startTime;
        }).observe({type:'largest-contentful-paint',buffered:true});
      });
      async function measurePage(){
        const response = await page.goto(origin+route,{waitUntil:'load',timeout:20000});
        const status = response.status();
        if(status===429||status===503) return {throttled:true};
        await page.locator(selector).first().waitFor({state:'visible',timeout:4000});
        const timing = await page.evaluate(async ()=>{
          const content=performance.now();
          await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
          return {content,lcp:window.__step3Lcp,fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime};
        });
        return {...timing,ready:true,destination:new URL(page.url()).pathname,status,throttled};
      }
      return {close:()=>context.close(),async measure(){
        if(throttled)return {throttled:true};
        try { return await measurePage(); }
        catch(error) {
          if(throttled)return {throttled:true};
          throw error;
        }
      }};
    } catch(error) { await context.close(); throw error; }
  }};
}
