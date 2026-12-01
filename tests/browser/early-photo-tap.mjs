// Bounded disposable early-photo tap proof. Resume with MFA_TRIAL_START; never replay completed trials.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright');
const repo=fileURLToPath(new URL('../../',import.meta.url)).replace(/\/$/,''),out=process.env.MFA_SCENARIO_OUT,app=process.env.APP_URL,seed=JSON.parse(fs.readFileSync(out+'/SEED.json'));
assert.equal(new URL(app).hostname,'127.0.0.1');assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
const {signInAsTestUser}=await import(repo+'/scripts/lib/session.mjs'),cookie=await signInAsTestUser(1);
const result={base:process.env.MFA_TAP_HEAD??'unrecorded',kind:'Chromium stand-in, 390x844 DPR3 touch, fresh contexts, no GPU; unthrottled local loopback',frameMeaning:'First frame: visible data-post-open-frame followed by next RAF opportunity. Separate decoded photo uses original double RAF. Neither is a physical screen measurement.',trials:[],pass:false};
let activePage,activeCdp;const save=()=>fs.writeFileSync(out+'/PROOF.json',JSON.stringify(result,null,2));let browser;
try{
 for(let n=Number(process.env.MFA_TRIAL_START??1);n<=3;n++){
 browser=await chromium.launch({...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--renderer-process-limit=1','--num-raster-threads=1','--disable-gpu','--single-process','--no-zygote','--js-flags=--max-old-space-size=96 --single-threaded']});
  const trial={n,requests:[],errors:[],completed:false};result.trials.push(trial);save();
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true,timezoneId:'UTC',serviceWorkers:'block'});context.setDefaultTimeout(20000);
  await context.addCookies(cookie.split('; ').map(p=>{const i=p.indexOf('=');return{name:p.slice(0,i),value:p.slice(i+1),url:app};}));await context.addCookies([{name:'lang',value:'en',url:app},{name:'time-zone',value:'UTC',url:app}]);
  await context.route('**/*',route=>{const u=new URL(route.request().url());return u.hostname!=='127.0.0.1'||u.pathname==='/api/jobs/tick'?route.abort():route.continue();});
  await context.addInitScript(()=>{
   const p=window.__tap1462={ready:null,down:null,up:null,frame:null,decoded:null,longTasks:[],pointers:[]};
   for(const name of ["pointerdown","pointerup","pointercancel"])document.addEventListener(name,e=>p.pointers.push({type:name,at:performance.now(),eventAt:e.timeStamp,x:e.clientX,y:e.clientY,target:e.target.tagName,tapControl:Boolean(e.target.closest("[data-tap-control]"))}),true);
   new PerformanceObserver(list=>p.longTasks.push(...list.getEntries().map(e=>({at:e.startTime,ms:e.duration,name:e.name})))).observe({type:'longtask',buffered:true});
   document.addEventListener('pointerdown',e=>{if(e.target.closest('[data-tap-control]'))p.down={at:performance.now(),eventAt:e.timeStamp};},true);
   document.addEventListener('pointerup',e=>{if(e.target.closest('[data-tap-control]'))p.up={at:performance.now(),eventAt:e.timeStamp};},true);
   const scan=()=>{
    if(p.ready===null&&document.querySelector('[data-feed-client-ready]'))p.ready=performance.now();
    if(p.up&&!p.frame){const frame=document.querySelector('[data-post-open-frame]');if(frame&&frame.getBoundingClientRect().width>0){p.frame={domAt:performance.now()};requestAnimationFrame(()=>{p.frame.opportunityAt=performance.now();});}}
    if(p.up&&!p.decoded){const image=document.querySelector('[data-post-open-frame] img');if(image?.complete&&image.naturalWidth&&image.getBoundingClientRect().width>0){p.decoded={domAt:performance.now()};requestAnimationFrame(()=>requestAnimationFrame(()=>{p.decoded.opportunityAt=performance.now();}));}}
    if(performance.now()<30000)requestAnimationFrame(scan);
   };requestAnimationFrame(scan);
  });
  const page=await context.newPage(),cdp=await context.newCDPSession(page);activePage=page;activeCdp=cdp;page.on('pageerror',e=>trial.errors.push(e.message));await cdp.send('Network.enable');
  cdp.on('Network.requestWillBeSent',e=>{const u=new URL(e.request.url);if(u.origin!==app)return;const h=Object.fromEntries(Object.entries(e.request.headers).map(([k,v])=>[k.toLowerCase(),v]));trial.requests.push({path:u.pathname,at:e.timestamp,wallTime:e.wallTime,rsc:h.rsc??null,prefetch:h['next-router-prefetch']??null,segment:h['next-router-segment-prefetch']??null,type:e.type});});
  fs.writeFileSync(out+'/trial-'+n+'-ATTEMPT.json',JSON.stringify({at:new Date().toISOString()}),{flag:'wx'});
  await cdp.send('Profiler.enable');await cdp.send('Profiler.setSamplingInterval',{interval:1000});
  await page.goto(app+'/',{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__tap1462.ready!==null);trial.profileStart=await page.evaluate(()=>performance.now());await cdp.send('Profiler.start');
  await page.waitForFunction(()=>performance.now()-window.__tap1462.ready>=1000);
  const photo=page.locator(`[data-post-id="${seed.postId}"] [data-tap-control]`).first();await photo.waitFor({state:'visible'});trial.feedImage=await photo.locator('img').first().evaluate(i=>({complete:i.complete,width:i.naturalWidth,src:i.currentSrc}));assert.ok(trial.feedImage.width>0,'fixture photo must decode before timing tap');const box=await photo.boundingBox();assert.ok(box);
  trial.mountedPostsBeforeTap=await page.locator('[data-post-id]').count();trial.visiblePostsBeforeTap=await page.evaluate(()=>[...document.querySelectorAll('[data-post-id]')].filter(e=>{const r=e.getBoundingClientRect();return r.height>0&&r.bottom>0&&r.top<innerHeight}).map(e=>e.getAttribute('data-post-id')));trial.targetBox=box;await page.touchscreen.tap(box.x+box.width/2,Math.min(box.y+box.height/2,700));trial.afterTap=await page.evaluate(()=>window.__tap1462);save();
  await page.waitForFunction(()=>window.__tap1462.frame?.opportunityAt!=null&&window.__tap1462.decoded?.opportunityAt!=null);await page.waitForFunction(()=>performance.now()-window.__tap1462.ready>=2100);
  const {profile}=await cdp.send('Profiler.stop');fs.writeFileSync(out+'/trial-'+n+'.cpuprofile',JSON.stringify(profile));
  trial.timing=await page.evaluate(()=>({...window.__tap1462,timeOrigin:performance.timeOrigin,navigation:performance.getEntriesByType('navigation')[0]?.toJSON()}));trial.handlerToFrame=trial.timing.frame.opportunityAt-trial.timing.up.at;trial.inputDispatchMs=trial.timing.up.at-trial.timing.up.eventAt;trial.tapToFrame=trial.timing.frame.opportunityAt-trial.timing.up.eventAt;trial.tapToDecodedPhoto=trial.timing.decoded.opportunityAt-trial.timing.up.eventAt;trial.tapAfterReady=trial.timing.up.eventAt-trial.timing.ready;save();
  await page.locator(`[data-post-detail-ready="${seed.postId}"]`).waitFor({state:'attached'});await page.waitForLoadState('networkidle');
  await page.screenshot({path:out+'/trial-'+n+'.png'});
  trial.refreshStartRequest=trial.requests.length;
  await page.evaluate(id=>window.dispatchEvent(new CustomEvent('post-readiness',{detail:{id}})),seed.postId);
  await page.waitForLoadState('networkidle');await page.waitForTimeout(700);trial.refreshRequests=trial.requests.slice(trial.refreshStartRequest);trial.prefetchBeforeTap=trial.requests.filter(q=>q.rsc==='1'&&q.prefetch!==null&&q.wallTime*1000-trial.timing.timeOrigin<trial.timing.up.eventAt);if(process.env.MFA_TAP_AFTER==='1'){assert.ok(trial.mountedPostsBeforeTap>=20,'full first page is mounted');const offscreen=trial.requests.filter(q=>q.prefetch!==null&&q.rsc==='1'&&q.path.startsWith('/posts/')&&!trial.visiblePostsBeforeTap.includes(q.path.split('/')[2]));assert.equal(offscreen.length,0,'offscreen cards never prefetch');assert.ok(trial.tapToFrame<=100,'first frame at most100ms');assert.equal(trial.prefetchBeforeTap.length,0,'no automatic prefetch before first interaction');assert.equal(trial.refreshRequests.filter(q=>q.rsc==='1'&&q.prefetch!==null).length,0,'refresh cannot restart automatic prefetch');assert.ok(trial.requests.some(q=>q.rsc==='1'&&q.prefetch!==null),'routes still prefetch after interaction');}trial.completed=true;save();await context.close();await browser.close();browser=null;
 }
 result.pass=result.trials.length===4-Number(process.env.MFA_TRIAL_START??1)&&result.trials.every(t=>t.completed);result.within100ms=result.trials.every(t=>t.tapToFrame<=100);
}catch(e){result.error=e.stack;process.exitCode=1;if(activePage)try{result.failureState=await activePage.evaluate(()=>({probe:window.__tap1462,path:location.pathname,frames:[...document.querySelectorAll('[data-post-open-frame]')].map(e=>({box:e.getBoundingClientRect().toJSON(),html:e.outerHTML.slice(0,1800)})),images:[...document.images].map(i=>({src:i.currentSrc,complete:i.complete,width:i.naturalWidth,box:i.getBoundingClientRect().toJSON()}))}));await activePage.screenshot({path:out+'/failure.png'});}catch{}if(activeCdp)try{const {profile}=await activeCdp.send('Profiler.stop');fs.writeFileSync(out+'/partial.cpuprofile',JSON.stringify(profile));}catch{}}finally{if(browser)await browser.close();result.endedAt=new Date().toISOString();save();console.log(JSON.stringify({pass:result.pass,error:result.error,times:result.trials.map(t=>t.tapToFrame)}));}
