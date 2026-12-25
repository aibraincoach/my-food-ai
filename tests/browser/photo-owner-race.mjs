// A's page is sending a photo at the instant another window signs B in. The page has already checked that it is A, and the
// browser may still add B's cookie: the server must refuse it, and A must keep the draft.
// Needs the disposable stack and its built app (docs/testing.md).
//   ONLY_ENGINE=chromium|firefox MFA_PLAYWRIGHT_MODULE=<playwright/index.mjs> node tests/browser/photo-owner-race.mjs
import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {createClient} from '@supabase/supabase-js';
import {signInAsTestUser,signInTestClient} from '../../scripts/lib/session.mjs';
const app=process.env.APP_URL,engine=process.env.ONLY_ENGINE??'chromium',count=Number(process.env.RACES??24);
assert.equal(process.env.MFA_TEST_DISPOSABLE,'1','Disposable stack required');
for(const key of ['APP_URL','NEXT_PUBLIC_SUPABASE_URL'])assert.equal(new URL(process.env[key]).hostname,'127.0.0.1',`${key} must be loopback`);
const admin=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}});
const people={},ids={};
for(const [name,slot] of [['A',1],['B',2]]){ids[name]=(await signInTestClient(slot)).user.id;people[name]=(await signInAsTestUser(slot)).split('; ').map(pair=>{const at=pair.indexOf('=');return{name:pair.slice(0,at),value:pair.slice(at+1),url:app};});}
const draftsOfB=async()=>{const {data,error}=await admin.from('post_upload_drafts').select('id').eq('user_id',ids.B);assert.ifError(error);return data.map(row=>row.id).sort();};
const image=await readFile(new URL('../fixtures/storage-photo.jpg',import.meta.url)),before=await draftsOfB();
const playwright=await import(process.env.MFA_PLAYWRIGHT_MODULE??'playwright');
const browser=await playwright[engine].launch({args:engine==='chromium'?['--no-sandbox']:[],...(process.env.TEST_BROWSER_EXECUTABLE?{executablePath:process.env.TEST_BROWSER_EXECUTABLE}:{})});
const token=cookies=>cookies.filter(cookie=>/auth-token/.test(cookie.name)).sort((x,y)=>x.name.localeCompare(y.name)).map(cookie=>cookie.value).join('');
const seen={};
try{
 for(let n=0;n<count;n++){
  // A new browser profile each time: a resend from the last round must not sign B in before A has picked the photo.
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',timezoneId:'UTC'});
  const signIn=name=>context.addCookies([...people[name],{name:'lang',value:'en',url:app},{name:'time-zone',value:'UTC',url:app}]);
  const holds=async name=>token(await context.cookies(app))===token(people[name]);
  await context.addInitScript(()=>{const real=window.fetch;window.fetch=function(input,init){if(String(input?.url??input).endsWith('/api/posts')&&init?.method==='POST')window.sending?.();return real.call(this,input,init);};});
  // Timing decides whether a send really picks up B's sign-in, and Chromium seldom does. Every third round it always arrives as B.
  const forced=n%3===2;let armed=false,switching=null;
  if(forced)await context.route('**/api/posts',async route=>{if(!switching)return route.fallback();await route.fulfill({response:await route.fetch({headers:{...route.request().headers(),cookie:people.B.map(({name,value})=>name+'='+value).join('; ')}})});});
await context.exposeBinding('sending',()=>{if(armed){armed=false;switching=signIn('B');}});
  const page=await context.newPage();page.setDefaultTimeout(20_000);
  const answers=[],named=[];page.on('response',response=>{if(response.url().endsWith('/api/posts')&&response.request().method()==='POST'){answers.push(response.status());named.push(response.request().headers()['x-signed-in-as']);}});
  const stored=()=>page.evaluate(()=>new Promise((done,fail)=>{const ask=indexedDB.open('mfa-uploads');ask.onerror=()=>fail(ask.error);ask.onsuccess=()=>{const db=ask.result,all=db.transaction('drafts').objectStore('drafts').getAll();
   all.onerror=()=>fail(all.error);all.onsuccess=()=>{db.close();done(all.result.map(row=>row.ownerId));};};}));
  await signIn('A');await page.goto(app,{waitUntil:'load'});
  await page.getByRole('button',{name:'Post a meal',exact:true}).click();await page.getByRole('button',{name:'Camera',exact:true}).click();await page.getByRole('textbox',{name:'Caption',exact:true}).waitFor();
  assert.ok(await holds('A'),'A picks the photo');armed=true;
  await page.locator('input[type=file]:not([capture])').first().setInputFiles({name:'meal.jpg',mimeType:'image/jpeg',buffer:image});
  for(let i=0;i<200&&!(answers.length&&switching);i++)await page.waitForTimeout(50);
  assert.ok(answers.length&&switching,'the photo was sent and B signed in');await switching;assert.ok(await holds('B'),'B is signed in now');
  await page.waitForTimeout(n%2?600:0);
  seen[answers[0]]=(seen[answers[0]]??0)+1;assert.deepEqual(await draftsOfB(),before,"nothing of A's is kept under B");assert.ok(forced?answers[0]===401:[200,401].includes(answers[0]),`answer ${answers[0]}`);
  assert.deepEqual(await stored(),[ids.A],'A keeps the draft');
  assert.deepEqual([...new Set(named)],[ids.A],'every send names A');
  await context.close();
 }
}finally{await browser.close();}
console.log(`ok: ${engine}: ${count} sends met a new sign-in; answers ${JSON.stringify(seen)} (401: arrived as B and was refused)`);
