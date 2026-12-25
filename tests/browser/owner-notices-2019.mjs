// #2019, Round 112: what a meal's owner is told on Home and on the meal's page, drawn in a real browser.
//   ONLY_ENGINE=chromium|firefox MFA_PLAYWRIGHT_MODULE=<playwright-core/index.mjs> [SHOTS=<folder>] node tests/browser/owner-notices-2019.mjs
import assert from 'node:assert/strict';import http from 'node:http';import fs from 'node:fs';import {build} from 'esbuild';import {compile} from '@tailwindcss/node';import {Scanner} from '@tailwindcss/oxide';import {splitPhrases} from './japanese-lines.mjs';
const root=new URL('../..',import.meta.url).pathname,engine=process.env.ONLY_ENGINE??'chromium',shots=process.env.SHOTS;
const modules={'next/link':`import React from 'react';export default ({prefetch,...props})=><a {...props}/>;`,
 'next/navigation':`const router={refresh(){window.__refreshed=(window.__refreshed??0)+1;},push(){},replace(){},prefetch(){}};export const useRouter=()=>router;export const usePathname=()=>'/';export const useSearchParams=()=>new URLSearchParams();`,
 '@/lib/supabase/client':`const session={user:{id:'me'}},row={select:()=>row,eq:()=>row,is:()=>row,in:()=>row,order:()=>row,limit:()=>row,abortSignal:()=>row,maybeSingle:async()=>({data:{handle:'mei',avatar_media_id:null}}),then:done=>done({data:[],error:null})},channel={on:()=>channel,subscribe:()=>channel};
  export const createClient=()=>({auth:{getSession:async()=>({data:{session}}),getUser:async()=>({data:{user:session.user}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},from:()=>row,rpc:()=>row,channel:()=>channel,removeChannel:async()=>{}});`};
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {NextIntlClientProvider} from 'next-intl';
import en from './messages/en.json';import ja from './messages/ja.json';import Card from './src/components/PostCard.tsx';import Overlay from './src/components/OutlineOverlay.tsx';import Thread from './src/components/Thread.tsx';
const q=new URLSearchParams(location.search),locale=q.get('locale')??'en',posts=window.__posts,p=posts[0];window.__events=[];
for(const name of ['open-entry','post-created'])window.addEventListener(name,event=>window.__events.push([name,event.detail]));
const page=()=>{const items=p.previousItems??p.items,initialized=items.length>0||p.status==='ready'||Boolean(p.answeredBefore);return <><Overlay owner={!q.get('other')} author={{userId:'me',handle:'mei'}} initialized={initialized} failReason={p.fail_reason} createdAt={p.created_at} refusedPhotos={p.refusedPhotos??[]} readOnly={false} postId={p.id} caption={p.caption} eatenAt={p.eaten_at} status={p.status} slides={p.slides} photo={p.slides[0]??null} items={items}/>{!q.get('other')&&<Thread mealOwner postId={p.id} status={p.status} initialized={initialized} failReason={p.fail_reason} initialComments={[]}/>}</>;};
createRoot(document.getElementById('app')).render(<NextIntlClientProvider locale={locale} messages={locale==='ja'?ja:en} timeZone="UTC">{q.get('page')?page():posts.map(post=><Card key={post.id} post={post}/>)}</NextIntlClientProvider>);`;
const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',jsx:'automatic',logLevel:'error',alias:{'@':root+'src'},define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_SUPABASE_URL':'"http://127.0.0.1:1"','process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY':'"test"','process.env':'{}'},
 plugins:[{name:'stand-ins',setup(api){api.onResolve({filter:/^(next\/(link|navigation)|@\/lib\/supabase\/client)$/},({path})=>({path,namespace:'next'}));api.onLoad({filter:/.*/,namespace:'next'},({path})=>({contents:modules[path],loader:'jsx',resolveDir:root}));}}]});
const css=(await compile(fs.readFileSync(root+'src/app/globals.css','utf8'),{base:root+'src/app',onDependency(){}})).build(new Scanner({sources:[{base:root+'src',pattern:'**/*.{ts,tsx}',negated:false}]}).scan());
const item={id:'i1',name:'Fried rice',portion_text:'1 plate',portion_grams:300,calories:520,protein_g:14,carbs_g:70,fat_g:18,fibre_g:3,sugar_g:4,sodium_mg:900,micronutrients:[]},photo=n=>({id:'p'+n,url:'/photo.svg?'+n,kind:'photo',width:800,height:800});
const make=(id,more)=>({id:'00000000-0000-4000-8000-00000000000'+id,user_id:'me',handle:'mei',caption:'Lunch with Grandma',eaten_at:'2026-12-25T12:00:00Z',created_at:'2026-12-25T12:00:00Z',visibility:'everyone',photoUrl:'/photo.svg',slides:[photo(1)],items:[],status:'ready',...more});
const states={failed:make(1,{status:'failed',fail_reason:'Unreadable model answer'}),again:make(2,{status:'processing',previousItems:[item]}),failedAgain:make(3,{status:'failed',fail_reason:'Unreadable model answer',previousItems:[item]}),
 refused:make(4,{items:[item],refusedPhotos:['p1']}),refusedFailed:make(5,{status:'failed',refusedPhotos:['p1']}),first:make(6,{status:'processing'}),ready:make(7,{items:[item]}),working:make(9,{status:'processing',refusedPhotos:['p1']}),typed:make(1,{status:'processing',photoUrl:null,slides:[]}),
 // Answered long ago, now again: a meal without foods, and a grouped meal, whose parts' old numbers aren't its own.
 emptyAgain:make(2,{status:'processing',answeredBefore:true}),question:make(3,{status:'needs_input',photoUrl:null,slides:[]}),second:make(8,{items:[item],slides:[photo(1),photo(2)],refusedPhotos:['p2']})};
let retry=204;const asked=[];
const server=http.createServer((request,response)=>{
 const url=new URL(request.url,'http://x'),send=(type,body,status=200)=>{response.writeHead(status,{'Content-Type':type});response.end(body);};
 if(url.pathname==='/app.js')return send('text/javascript',bundle.outputFiles[0].text);if(url.pathname==='/app.css')return send('text/css',css);
 if(url.pathname==='/photo.svg')return send('image/svg+xml','<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="800" height="800" fill="#c9a36b"/><circle cx="400" cy="400" r="260" fill="#f4ead8"/></svg>');
 if(url.pathname.endsWith('/retry')){asked.push(url.pathname);return send('application/json',retry===204?undefined:'{}',retry);}
 if(url.pathname.startsWith('/api/'))return send('application/json','{}');if(url.pathname!=='/')return send('text/plain','',404);
 send('text/html','<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app.css"><body><div id="app"></div><script>window.__posts='+JSON.stringify(url.searchParams.get('states').split(',').map(name=>states[name]))+'</script><script src="/app.js"></script>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await(await import(process.env.MFA_PLAYWRIGHT_MODULE))[engine].launch(engine==='chromium'?{args:['--no-sandbox']}:{}),base=`http://127.0.0.1:${server.address().port}/`;
const open=async query=>{const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.setDefaultTimeout(8000);page.on('pageerror',error=>errors.push(error.message));await page.goto(base+'?'+query);await page.locator('#app > *').first().waitFor();return{page,errors};};
const plain=text=>text.replaceAll('\u200b','');
// Pictures are taken with every photo loaded, in a window as tall as the page: Chromium's full-page picture moves the photo rail off its slide.
const shot=async(page,name)=>{if(shots){await page.evaluate(async()=>{for(const image of document.images){image.loading='eager';}await Promise.all([...document.images].map(image=>image.decode().catch(()=>{})));});await page.setViewportSize({width:390,height:await page.evaluate(()=>document.documentElement.scrollHeight)});await page.waitForTimeout(500);fs.mkdirSync(shots,{recursive:true});await page.screenshot({path:`${shots}/${engine}-owner-${name}.png`});}};
const EN=JSON.parse(fs.readFileSync(root+'messages/en.json','utf8')),JA=JSON.parse(fs.readFileSync(root+'messages/ja.json','utf8'));
const T={en:{leave:EN.post.leaveNotifyBlocked,again:'Working out new numbers…',refused:"This photo can't be shown, so others don't see it. Only you see this message.",edit:'Edit meal',retry:'Try again',other:'Choose another photo',second:"Photo 2 can't be shown, so others don't see it. Only you see this message.",notUpdated:'The meal could not be updated.',working:'Working out the nutrition…',later:'You can choose another photo once the meal is finished.'},ja:{leave:JA.post.leaveNotifyBlocked,again:'新しい数値を計算しています…',refused:'この写真は表示できないため、ほかの人には見えません。このメッセージはあなただけに表示されています。',edit:'食事を編集',retry:'もう一度試す',other:'別の写真を選ぶ',second:'2枚目の写真は表示できないため、ほかの人には見えません。このメッセージはあなただけに表示されています。',notUpdated:JA.thread.updateFailed,working:JA.post.workingOutNutrition,later:'食事の処理が終わると、別の写真を選べます。'}};
try{
 for(const locale of ['en','ja']){const t=T[locale];
  const {page,errors}=await open('states=failed,again,failedAgain,refused,refusedFailed,first,ready,second,working&locale='+locale),card=n=>page.locator('article').nth(n);await card(8).waitFor();
  const box=n=>card(n).locator('[data-meal-failed]'),refused=n=>card(n).locator('[data-refused-photo]'),old=n=>card(n).locator('[data-old-numbers]');
  assert.deepEqual(await Promise.all([0,1,2,3,4,5,6,7,8].map(async n=>[await box(n).count(),await old(n).count(),await refused(n).count()].join(''))),['100','010','000','001','101','000','000','000','001'],locale);
  assert.equal(await box(0).getByRole('link',{name:t.edit}).getAttribute('href'),`/posts/${states.failed.id}#comment-field`);
  assert.match(await old(1).innerText(),/520/);assert.ok((await old(1).innerText()).includes(t.again));assert.equal(await old(1).getByText(/520/).evaluate(node=>getComputedStyle(node).opacity),'0.5');
  assert.match(await card(2).innerText(),/520/);assert.ok(plain(await card(2).innerText()).includes(plain(t.notUpdated)),'the old numbers are there: only the update failed');assert.equal(await card(5).locator('[data-meal-waiting]').count(),1);assert.doesNotMatch(await card(0).innerText(),/kcal|\b0\b.*g/);assert.ok(!(await card(5).innerText()).includes(t.again));
  assert.ok(plain(await refused(3).innerText()).includes(t.refused));for(const n of [4,8]){assert.equal(await refused(n).getByRole('button').count(),0,'a photo can only be added to a finished meal');assert.ok(plain(await refused(n).innerText()).includes(t.later));}
  assert.equal((await refused(3).boundingBox()).height,(await refused(4).boundingBox()).height,'nothing moves when the meal is finished');for(const node of await page.locator('[data-meal-failed] button,[data-meal-failed] a,[data-refused-photo] button').all())assert.equal((await node.boundingBox()).height,44);
  if(locale==='ja')assert.deepEqual(await splitPhrases(page,'.phrases'),[]);
  await refused(3).getByRole('button',{name:t.other}).click();assert.deepEqual(await page.evaluate(()=>window.__events.pop()),['open-entry',{entry:'camera',forPost:states.refused.id,notEaten:false}]);
  assert.equal(await page.locator('[data-wait-tip]').count(),0,'no tip card on Home');assert.ok((await card(5).innerText()).includes(t.leave),'Home says the meal updates by itself');
  assert.deepEqual(errors,[]);await shot(page,'home-'+locale);await page.close();
 }
 {// Try again: a refusal says so, a success hands the meal back to Home.
  const {page}=await open('states=failed'),box=page.locator('[data-meal-failed]');retry=409;await box.getByRole('button',{name:'Try again'}).click();await box.getByRole('alert').waitFor();
  retry=204;await box.getByRole('button',{name:'Try again'}).click();await page.waitForFunction(()=>window.__events.some(([name])=>name==='post-created'));assert.equal(asked.length,2);await page.close();
 }
 {// A meal that had an answer gets no waiting time, on Home or on its page, however old it is.
  const long=new RegExp([EN.post.waitTakingLonger,'Usually about',EN.post.waitTurnOn].join('|')),home=await open('states=emptyAgain'),card=home.page.locator('article');
  assert.ok((await card.innerText()).includes(T.en.again));assert.doesNotMatch(await card.innerText(),long);assert.equal(await home.page.locator('[data-meal-waiting]').count(),0);assert.deepEqual(home.errors,[]);await home.page.close();
  const own=await open('page=1&states=emptyAgain'),text=await own.page.locator('#app').innerText();assert.equal(text.split(T.en.again).length,2);assert.doesNotMatch(text,long);assert.equal(await own.page.locator('[data-meal-waiting],[data-wait-tip]').count(),0);assert.deepEqual(own.errors,[]);await own.page.close();
  // A typed meal has no photo above the block, and still says once that it's being worked out.
  const typed=await open('page=1&states=typed');assert.equal((await typed.page.locator('#app').innerText()).split(T.en.working).length,2,'said once');assert.deepEqual(typed.errors,[]);await shot(typed.page,'page-typed-en');await typed.page.close();
  // Someone else reads one word, and nothing about why or what is asked of the owner.
  for(const [state,word] of [['first','coming'],['typed','coming'],['again','updating'],['question',null]]){
   const {page,errors}=await open('page=1&other=1&states='+state),read=await page.locator('#app').innerText();
   assert.doesNotMatch(read,/Working out|Updating nutrition|quick question|Usually about/,state);assert.equal(await page.locator('.opacity-50,[data-meal-waiting],[data-wait-tip]').count(),0,state);
   assert.deepEqual(await page.locator('[data-shared-numbers]').evaluateAll(nodes=>nodes.map(node=>node.dataset.sharedNumbers)),word?[word]:[],state);if(state==='again')assert.match(read,/520/);
   assert.deepEqual(errors,[],state);await shot(page,'other-'+state);await page.close();
  }
 }
 for(const [state,locale] of [['failed','en'],['failed','ja'],['again','en'],['again','ja'],['refused','en'],['refused','ja'],['failedAgain','en'],['second','en'],['second','ja'],['working','en'],['working','ja']]){const t=T[locale];
  const {page,errors}=await open(`page=1&states=${state}&locale=${locale}`),text=plain(await page.locator('#app').innerText());
  const count=async selector=>page.locator(selector).count();
  if(state==='failed'){assert.equal(await count('[data-meal-failed]'),1);assert.equal(await page.getByRole('button',{name:t.retry}).count(),1,'said once, not again under the comments');await page.getByRole('button',{name:t.edit}).click();assert.equal(await page.evaluate(()=>document.activeElement.id),'comment-field');}
  if(state==='failedAgain'){assert.equal(await page.getByRole('button',{name:t.retry}).evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(255, 255, 255)');assert.equal(await count('[data-meal-failed]'),0);assert.match(text,/520/);assert.equal(await page.getByRole('button',{name:t.retry}).count(),1);}
  if(locale==='ja')assert.deepEqual(await splitPhrases(page,'.phrases'),[]);
  if(state==='again'){assert.equal(text.split(t.again).length,2,'said once');assert.doesNotMatch(text,/Updating the meal|食事を更新中|Consumed · all/);assert.equal(await page.locator('.opacity-50').filter({hasText:'520'}).count()>0,true);}
  if(state==='refused')assert.ok(text.includes(t.refused));if(state==='working'){assert.ok(text.includes(t.refused)&&text.includes(t.later));assert.equal(await count('[data-meal-waiting]'),1);assert.equal(text.split(t.working).length,2,'said once');assert.doesNotMatch(text,/Updating|更新中/);assert.equal((await page.locator('[data-meal-waiting]').boundingBox()).x,16);assert.equal(await page.evaluate(()=>{const text=document.querySelector('[data-wait-tip]'),close=text.parentElement.querySelector('button').getBoundingClientRect(),range=document.createRange();range.selectNodeContents(text);return [...range.getClientRects()].some(line=>line.right>close.left&&line.bottom>close.top&&line.top<close.bottom);}),false,'the close button never covers the tip');}
  if(state==='second'){assert.equal(await count('[data-refused-dot]'),1);const dot=await page.locator('[data-refused-dot]').boundingBox();assert.deepEqual([dot.width,dot.height].map(Math.round),[12,12]);assert.equal(await page.getByRole('button',{name:locale==='ja'?/2/:'Meal photo 2'}).locator('[data-refused-dot]').count(),1);assert.equal(await count('[data-refused-photo]'),0,'the first photo is fine');await page.evaluate(()=>window.dispatchEvent(new CustomEvent('meal-photo-go',{detail:{postId:window.__posts[0].id,mediaId:'p2'}})));await page.locator('[data-refused-photo]').waitFor();assert.ok(plain(await page.locator('[data-refused-photo]').innerText()).includes(t.second));await shot(page,`page-${state}-${locale}`);assert.equal(await page.locator('[data-refused-photo]').count(),1,'the message stays with the second photo');}
  assert.deepEqual(errors,[],state);await shot(page,`page-${state}-${locale}`);
  if(state==='working'){// The tip card replaces the line that says the same; closing it brings the line back. Every tip breaks between phrases.
   const block=page.locator('[data-meal-waiting]'),tip=page.locator('[data-wait-tip]'),aside=page.locator('aside').filter({has:tip}),close=await aside.locator('button').first().boundingBox();
   assert.ok(close.width>=44&&close.height>=44);assert.ok(!(await block.innerText()).includes(t.leave));
   if(locale==='ja'){for(let n=0;n<3;n++){assert.deepEqual(await splitPhrases(page,'[data-wait-tip]'),[]);if(n<2)await aside.getByRole('button',{name:JA.post.waitTipNext}).click();}}
   await aside.locator('button').first().click();await aside.waitFor({state:'detached'});assert.ok((await block.innerText()).includes(t.leave));assert.deepEqual(errors,[]);
  }
  await page.close();
 }
 console.log(engine+': ok');
}finally{await browser.close();server.close();}
