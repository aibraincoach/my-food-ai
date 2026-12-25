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
const seen={};
try{
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',timezoneId:'UTC'});
 const signIn=name=>context.addCookies([...people[name],{name:'lang',value:'en',url:app},{name:'time-zone',value:'UTC',url:app}]);
 await context.addInitScript(()=>{const real=window.fetch;window.fetch=function(input,init){if(String(input?.url??input).endsWith('/api/posts')&&init?.method==='POST')window.sending?.();return real.call(this,input,init);};});
 let armed=false,switching=null;await context.exposeBinding('sending',()=>{if(armed){armed=false;switching=signIn('B');}});
 const page=await context.newPage();page.setDefaultTimeout(20_000);
 const answers=[];page.on('response',response=>{if(response.url().endsWith('/api/posts')&&response.request().method()==='POST')answers.push(response.status());});
 const storage=clear=>page.evaluate(clear=>new Promise(done=>{const ask=indexedDB.open('mfa-uploads');ask.onsuccess=()=>{const db=ask.result,names=[...db.objectStoreNames];if(!names.length){db.close();return done([]);}
  const tx=db.transaction(names,'readwrite');let rows=[];if(clear)for(const name of names)tx.objectStore(name).clear();else{const all=tx.objectStore('drafts').getAll();all.onsuccess=()=>{rows=all.result.map(row=>row.ownerId);};}
  tx.oncomplete=()=>{db.close();done(rows);};};}),clear);
 await signIn('A');await page.goto(app,{waitUntil:'load'});
 for(let n=0;n<count;n++){
  await context.clearCookies();await signIn('A');await storage(true);await page.goto(app,{waitUntil:'load'});answers.length=0;switching=null;
  await page.getByRole('button',{name:'Post a meal',exact:true}).click();await page.getByRole('button',{name:'Camera',exact:true}).click();await page.getByRole('textbox',{name:'Caption',exact:true}).waitFor();
  armed=true;await page.locator('input[type=file]:not([capture])').first().setInputFiles({name:'meal.jpg',mimeType:'image/jpeg',buffer:image});
  for(let i=0;i<100&&!answers.length;i++)await page.waitForTimeout(50);await switching;assert.ok(answers.length,'the photo was sent');
  seen[answers[0]]=(seen[answers[0]]??0)+1;assert.ok([200,403].includes(answers[0]),`answer ${answers[0]}`);
  assert.deepEqual(await draftsOfB(),before,"nothing of A's is kept under B");assert.deepEqual(await storage(false),[ids.A],'A keeps the draft');
 }
}finally{await browser.close();}
console.log(`ok: ${engine}: ${count} sends met a new sign-in; answers ${JSON.stringify(seen)} (403: arrived as B and was refused)`);
