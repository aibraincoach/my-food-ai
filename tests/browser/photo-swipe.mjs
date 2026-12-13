// Run against an owned loopback app and a disposable meal with exactly three
// photos. TEST_SESSION_FILE contains Playwright cookies for the test account.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const app=process.env.APP_URL,postId=process.env.PHOTO_SWIPE_POST_ID;
assert.equal(new URL(app).hostname,'127.0.0.1');
assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
assert.match(postId,/^[0-9a-f-]{36}$/i);
const {chromium}=await import(process.env.MFA_PLAYWRIGHT_MODULE??'playwright');
const browser=await chromium.launch({...(process.env.TEST_CHROMIUM_EXECUTABLE?{executablePath:process.env.TEST_CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
const result={scope:'Chromium touch emulation, owned loopback fixture; physical phone and production unproved',cases:[],errors:[],pass:false};
try{
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 await context.addCookies(JSON.parse(await fs.readFile(process.env.TEST_SESSION_FILE,'utf8')));
 await context.route('**/*',route=>new URL(route.request().url()).hostname!=='127.0.0.1'?route.abort():route.continue());
 const page=await context.newPage();page.on('pageerror',error=>result.errors.push(error.message));
 await page.goto(`${app}/posts/${postId}`,{waitUntil:'domcontentloaded'});
 const frame=page.locator('[data-photo-swipe-frame]'),image=frame.locator('img').first();await image.waitFor();
 await frame.scrollIntoViewIfNeeded();const box=await frame.boundingBox();assert.ok(box);const y=Math.round(box.y+box.height/2),left=Math.round(box.x+box.width*0.25),right=Math.round(box.x+box.width*0.75),middle=Math.round(box.x+box.width/2);
 const cdp=await context.newCDPSession(page);
 const touch=async(type,x,dy=y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y:dy,id:1}]});
 const src=()=>image.getAttribute('src');
 async function drag(from,to,{follows=false}={}){
  await touch('touchStart',from);
  for(let n=1;n<=6;n++){
   await touch('touchMove',Math.round(from+(to-from)*n/6));
   if(follows&&n===3){await page.waitForFunction(()=>new DOMMatrix(getComputedStyle(document.querySelector('[data-photo-swipe-frame]')).transform).m41<0);}
  }
  await touch('touchEnd',to);
  await page.waitForFunction(()=>new DOMMatrix(getComputedStyle(document.querySelector('[data-photo-swipe-frame]')).transform).m41===0);
 }
 const first=await src();await drag(left,right);assert.equal(await src(),first);result.cases.push('first photo ignores swipe back');
 await drag(right,left,{follows:true});await page.waitForFunction(first=>document.querySelector('[data-photo-swipe-frame] img').getAttribute('src')!==first,first);const second=await src();result.cases.push('photo follows finger and advances to second');
 await drag(right,left);await page.waitForFunction(second=>document.querySelector('[data-photo-swipe-frame] img').getAttribute('src')!==second,second);const third=await src();assert.notEqual(third,first);
 await drag(right,left);await frame.locator(':scope[data-slide-kind=card]').waitFor();result.cases.push('third photo advances to results');
 await drag(right,left);assert.equal(await frame.getAttribute('data-slide-kind'),'card');
 await drag(left,right);await page.waitForFunction(third=>document.querySelector('[data-photo-swipe-frame] img')?.getAttribute('src')===third,third);
 await drag(left,right);await page.waitForFunction(second=>document.querySelector('[data-photo-swipe-frame] img').getAttribute('src')===second,second);
 await drag(left,right);await page.waitForFunction(first=>document.querySelector('[data-photo-swipe-frame] img').getAttribute('src')===first,first);result.cases.push('back through second to first');
 await drag(right,right-box.width*0.05);assert.equal(await src(),first);result.cases.push('short drag stays on current photo');
 await touch('touchStart',middle);await touch('touchMove',middle,y-100);await touch('touchEnd',middle);assert.equal(await src(),first);result.cases.push('vertical gesture keeps photo');
 assert.deepEqual(result.errors,[]);result.pass=true;await context.close();
}finally{
 await browser.close();
 if(process.env.PHOTO_SWIPE_OUT)await fs.writeFile(process.env.PHOTO_SWIPE_OUT,JSON.stringify(result,null,2));
 console.log(JSON.stringify(result));
}
