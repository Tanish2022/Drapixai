// Invoked by verify-website-experience.mjs --speed. Never collect session or query values.
import fs from 'node:fs';
import path from 'node:path';

export async function measureWebsite({browser, guest, merchant, admin, origin, out, requests, publicRoutes, mobile, customerId}) {
  const profile = mobile
    ? {viewport:{width:390,height:844}, latencyMs:80, mbps:10, cpu:2}
    : {viewport:{width:1440,height:1000}, latencyMs:40, mbps:25, cpu:1};
  const paired = process.env.DRAPIXAI_ISOLATED_WEB_TEST === '1';
  const report = { browser:browser.version(), apiDelayMs:100, ...profile, cache:paired?'fresh context then repeat':'disabled', samples:[] };
  const file = path.join(out,'speed.json');
  console.log('Speed results: ' + file);
  const pages = [...publicRoutes, '/tryon'];
  const {protectedRoutes} = await import('./lib/website-routes.mjs');
  const errors = [];
  for (const [storageState, routes] of [[guest,pages],[merchant,protectedRoutes],[admin,['/admin']]]) {
    for (const route of routes) {
      const context = await browser.newContext({storageState,viewport:profile.viewport,isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
      const page = await context.newPage();
      page.on('pageerror', e => errors.push(e.message));
      const session = await context.newCDPSession(page);
      await session.send('Network.enable');
      if (mobile) await session.send('Emulation.setCPUThrottlingRate', {rate:profile.cpu});
      // Playwright context.route disables HTTP caching. Keep the loopback boundary
      // at the protocol level so repeat visits can reuse immutable resources.
      let closing = false;
      session.on('Fetch.requestPaused', async ({requestId,request,resourceType}) => {
        try {
          if (new URL(request.url).origin === origin) await session.send('Fetch.continueRequest',{requestId});
          else {
            errors.push(route+' attempted an external request');
            await session.send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});
          }
        } catch (error) {
          // Chrome can retire a speculative subresource before continueRequest.
          // Keep the diagnostic. Never ignore external requests or navigation failures.
          if (new URL(request.url).origin === origin && resourceType !== 'Document' &&
              (error.message.includes('Invalid InterceptionId') || closing)) {
            (report.retiredSubresources ??= []).push({route,resourceType,path:new URL(request.url).pathname});
          } else errors.push(route+' interception failed: '+error.message);
        }
      });
      await session.send('Fetch.enable',{patterns:[{urlPattern:'http*'}]});
      await session.send('Network.setCacheDisabled',{cacheDisabled:!paired});
      await session.send('Network.emulateNetworkConditions',{offline:false, latency:report.latencyMs,
        downloadThroughput:report.mbps*125000, uploadThroughput:5*125000});
      await page.addInitScript(id => {
        window.speed = {lcp:0, content:0};
        new PerformanceObserver(list => {
          for (const item of list.getEntries()) window.speed.lcp = item.startTime;
        }).observe({type:'largest-contentful-paint', buffered:true});
        const check = () => {
          const text = document.body?.innerText || '';
          const errorPage = ['/missing-task3-page','/terms/invalid'].includes(location.pathname);
          const expected = !['/dashboard','/settings'].includes(location.pathname) || text.includes(id);
          if (text.length > 10 && expected && (errorPage || document.documentElement.dataset.theme)
            && !/Preparing the next view|Loading (your|account|subscription|administration|workspace)|Checking your account/i.test(text)) {
            requestAnimationFrame(() => { window.speed.content = performance.now(); });
          } else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      },customerId);
      for (let pass = 1; pass <= 3; pass++) {
        const start = requests.length;
        const response = await page.goto(origin+route,{waitUntil:'load',timeout:20000});
        await page.waitForFunction(() => window.speed.content > 0, null, {timeout:4000}).catch(()=>{});
        // Allow late paint observations. This observation interval isn't added to the timing.
        await page.waitForTimeout(300);
        const timing = await page.evaluate(() => {
          const nav = performance.getEntriesByType('navigation')[0];
          const resources = performance.getEntriesByType('resource');
          const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0;
          const data = Math.max(0,...resources.filter(r=>r.name.startsWith(location.origin+'/api/')).map(r=>r.responseEnd));
          const {lcp,content} = window.speed;
          return {ttfb:Math.round(nav.responseStart), fcp:Math.round(fcp), lcp:Math.round(lcp),
            cached:resources.filter(r=>r.transferSize===0 && r.decodedBodySize>0).length,
            content:Math.round(content), load:Math.round(nav.loadEventEnd), data:Math.round(data),
            open:Math.round(Math.max(fcp,lcp,content)), resources:resources.length,
            kb:Math.round((nav.transferSize+resources.reduce((sum,r)=>sum+r.transferSize,0))/1024),
            calls:resources.filter(r=>r.name.startsWith(location.origin+'/api/')).map(r=>new URL(r.name).pathname)};
        });
        const sample = {route,pass,visit:paired && pass>1?'warm':'cold',status:response.status(),destination:new URL(page.url()).pathname,...timing,
          backend:requests.slice(start).map(r=>r.path)};
        if (protectedRoutes.includes(route) && sample.backend.filter(p => p === '/auth/terms').length !== 1) {
          errors.push(route + ' should request terms exactly once');
        }
        report.samples.push(sample);
        fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');
        if (!timing.content || !timing.fcp || sample.destination !== (route==='/tryon'?'/demo':route)
          || (sample.status!==200 && !(sample.status===404 && ['/missing-task3-page','/terms/invalid'].includes(route)))) {
          console.warn('Check',route,sample.status,sample.destination,timing.content);
          errors.push(route);
        }
      }
      closing = true;
      await context.close();
    }
  }
  report.byVisit = {};
  for(const visit of ['cold','warm']) {
    const times=report.samples.filter(r=>r.visit===visit).map(r=>r.open).sort((a,b)=>a-b);
    if(!times.length) continue;
    const targetMs=mobile?2500:1000;
    report.byVisit[visit]={count:times.length,p95:times[Math.ceil(times.length*.95)-1],targetMs,underTarget:times.filter(ms=>ms<targetMs).length};
  }
  fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');
  console.log('Opening time by visit',report.byVisit);
  if (errors.length) throw Error('Unexpected speed samples: '+errors.join(', '));
}
