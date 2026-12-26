// #1597, second round: the waiting text on Home keeps one height in every state, and on the meal's own page the photo stays
// where it is from the first second to the numbers. The page is the real PostDetail with stand-ins for the database.
//   ONLY_ENGINE=chromium|firefox MFA_PLAYWRIGHT_MODULE=<playwright-core/index.mjs> [SHOTS=<folder>] node tests/browser/wait-states-1597.mjs
import assert from 'node:assert/strict';import http from 'node:http';import fs from 'node:fs';import {build} from 'esbuild';import {splitPhrases} from './japanese-lines.mjs';import {compile} from '@tailwindcss/node';import {Scanner} from '@tailwindcss/oxide';
const root=new URL('../..',import.meta.url).pathname,engine=process.env.ONLY_ENGINE??'chromium',shots=process.env.SHOTS;
const modules={'next/link':`import React from 'react';export default ({prefetch,scroll,...props})=><a {...props}/>;`,
 'next/navigation':`const router={refresh(){},push(){},replace(){},prefetch(){}};export const useRouter=()=>router;export const usePathname=()=>'/';export const useSearchParams=()=>new URLSearchParams();export const notFound=()=>{throw Error('not found')};export const redirect=to=>{throw Error('redirect '+to)};`,
 'next/server':'export const connection=async()=>{};','@/components/Sidebar':'export default ()=>null;','next/font/local':`export default ()=>({className:'',variable:''});`,
 'next/headers':`export const cookies=async()=>({get:()=>({value:'UTC'})});export const headers=async()=>new Headers();`,
 'next-intl/server':`import {createTranslator} from 'next-intl';export const getTranslations=async namespace=>createTranslator({locale:window.__locale,messages:window.__messages,namespace});`,
 'node:crypto':`export const randomUUID=()=>'00000000-0000-4000-8000-0000000000aa';`,
 '@/lib/auth/verified-user':`export const verifiedUserId=async()=>'me';`,
 '@/lib/posts/timeline':'export const readPostComments=async()=>[];',
 '@/lib/posts/items':`export const isUuid=()=>true;export const getPostDetailCore=async()=>window.__detail;export const getPostDetailSecondary=async()=>({items:window.__detail.items,hydrated:{},openFallback:false,isDrink:false,cardData:null});`,
 '@/lib/supabase/server':`const rpc=name=>Promise.resolve({data:name==='meal_venue'?window.__venue:[],error:null});const row={select:()=>row,eq:()=>row,maybeSingle:async()=>({data:{post_id:'x'},error:null})};
  export const createClient=async()=>({auth:{getUser:async()=>({data:{user:{id:'me',is_anonymous:false}}})},from:()=>row,rpc});`,
 '@/lib/supabase/client':`const session={user:{id:'me'}},row={select:()=>row,eq:()=>row,is:()=>row,in:()=>row,order:()=>row,limit:()=>row,abortSignal:()=>row,maybeSingle:async()=>({data:{handle:'mei',avatar_media_id:null}}),then:done=>done({data:[],error:null})},channel={on:()=>channel,subscribe:()=>channel};
  export const createClient=()=>({auth:{getSession:async()=>({data:{session}}),getUser:async()=>({data:{user:session.user}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},from:()=>row,rpc:()=>row,channel:()=>channel,removeChannel:async()=>{}});`};
const names=Object.keys(modules).map(name=>name.replace(/[/.]/g,'\\$&')).join('|');
const entry=`import React,{Suspense} from 'react';import {createRoot} from 'react-dom/client';import {NextIntlClientProvider} from 'next-intl';
import en from './messages/en.json';import ja from './messages/ja.json';import Card from './src/components/PostCard.tsx';import PostDetail from './src/components/PostDetail.tsx';import Shell from './src/components/PostPageShell.tsx';import PushPrompt from './src/components/PushPrompt.tsx';import DeletePostSheet from './src/components/DeletePostSheet.tsx';
const q=new URLSearchParams(location.search),locale=q.get('locale')??'en',messages=locale==='ja'?ja:en;window.__locale=locale;window.__messages=messages;window.__events=[];for(const name of ['meal-push-prompt-open','delete-post'])window.addEventListener(name,event=>window.__events.push([name,event.detail?.id]));
const show=node=>createRoot(document.getElementById('app')).render(<NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">{node}</NextIntlClientProvider>);
if(q.get('page'))PostDetail({id:window.__detail.post.id}).then(node=>show(<Shell>{node}</Shell>));else show(<main className="mx-auto max-w-phone">{window.__posts.map(post=><Card key={post.id} post={post}/>)}<PushPrompt/><DeletePostSheet/></main>);`;
const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',jsx:'automatic',logLevel:'error',alias:{'@':root+'src'},define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY':'"test"','process.env.NEXT_PUBLIC_SUPABASE_URL':'"http://127.0.0.1:1"','process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY':'"test"','process.env':'{}'},
 plugins:[{name:'stand-ins',setup(api){api.onResolve({filter:new RegExp('^('+names+')$')},({path})=>({path,namespace:'next'}));api.onLoad({filter:/.*/,namespace:'next'},({path})=>({contents:modules[path],loader:'jsx',resolveDir:root}));}}]});
const css=(await compile(fs.readFileSync(root+'src/app/globals.css','utf8'),{base:root+'src/app',onDependency(){}})).build(new Scanner({sources:[{base:root+'src',pattern:'**/*.{ts,tsx}',negated:false}]}).scan());
const EN=JSON.parse(fs.readFileSync(root+'messages/en.json','utf8')),JA=JSON.parse(fs.readFileSync(root+'messages/ja.json','utf8')),fdc=await import('../../src/lib/posts/fdc-wait.ts');
const item={id:'i1',name:'Fried rice',portion_text:'1 plate',portion_grams:300,calories:520,protein_g:14,carbs_g:70,fat_g:18,fibre_g:3,sugar_g:4,sodium_mg:900,micronutrients:[]},photo={id:'p1',url:'/photo.svg',kind:'photo',width:800,height:800};
const locales=(process.env.ONLY_LOCALE??'en,ja').split(',');
const make=(id,more)=>({id:'00000000-0000-4000-8000-00000000000'+id,user_id:'me',handle:'mei',caption:'Lunch with Grandma',eaten_at:'2026-12-25T12:00:00Z',created_at:new Date().toISOString(),analysis_initialized_at:null,servings:1,visibility:'everyone',share_code:'Ab3dEf5h',photoUrl:'/photo.svg',slides:[photo],items:[],status:'processing',...more});
const old={created_at:'2026-12-25T12:00:00Z'},words={photoUrl:null,slides:[]},done={status:'ready',modelCommentId:'00000000-0000-4000-8000-0000000000c1',analysisFingerprint:'fingerprint',items:[item],analysis_initialized_at:'2026-12-25T12:00:00Z'};
const states={working:make(1,{}),busy:make(2,{fail_reason:fdc.FDC_RATE_LIMITED}),outage:make(3,{fail_reason:fdc.FDC_OUTAGE_WAITING}),longer:make(4,old),typed:make(5,words),ready:make(1,done),typedReady:make(5,{...words,...done}),failed:make(6,{status:'failed',fail_reason:'x'}),failedTyped:make(7,{...words,status:'failed',fail_reason:'meta: 400'}),failedBusy:make(8,{status:'failed',fail_reason:'fdc: 429'})};
for(const [name,visibility] of [['working','followers'],['ready','followers']])states[name+'Followers']={...states[name],visibility,share_code:null};
const detail=post=>({post,card:post,slides:post.slides,photo:post.photoUrl,items:post.items,cardData:null,identification:null});
const stats={photo:{kind:'photo',count:40,medianMs:55_000,p90Ms:170_000},typed:{kind:'typed',count:40,medianMs:55_000,p90Ms:58_000}};
const server=http.createServer((request,response)=>{
 const url=new URL(request.url,'http://x'),send=(type,body,status=200)=>{response.writeHead(status,{'Content-Type':type});response.end(body);};
 if(url.pathname==='/app.js')return send('text/javascript',bundle.outputFiles[0].text);if(url.pathname==='/app.css')return send('text/css',css);
 if(url.pathname==='/photo.svg')return send('image/svg+xml','<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="800" height="800" fill="#c9a36b"/><circle cx="400" cy="400" r="260" fill="#f4ead8"/></svg>');
 if(url.pathname==='/api/me/wait-stats')return send('application/json',JSON.stringify({...stats,hintsSeen:new URL(request.headers.referer).searchParams.get('tips')?[]:['wait_tips'],mealCount:1}));
 if(url.pathname==='/api/social/statistics')return send('application/json','{"views":0,"link_opens":0,"likes":0,"comments":0,"new_followers":0}');
 if(url.pathname.startsWith('/api/'))return send('application/json','{}');if(url.pathname!=='/')return send('text/plain','',404);
 const list=url.searchParams.get('states').split(',').map(name=>states[name].created_at===old.created_at?states[name]:{...states[name],created_at:new Date().toISOString()});
 send('text/html','<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app.css"><body><div id="app"></div><script>window.__venue={place_id:null,name:null,has_location:true,lat:35.6,lng:139.7};window.__posts='+JSON.stringify(list)+';window.__detail='+JSON.stringify(detail(list[0]))+'</script><script src="/app.js"></script>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await(await import(process.env.MFA_PLAYWRIGHT_MODULE))[engine].launch(engine==='chromium'?{args:['--no-sandbox']}:{}),base=`http://127.0.0.1:${server.address().port}/`;
// `push`: what this browser says about notifications. 'none' has no notifications at all.
const open=async(query,push='none',width=390)=>{const context=await browser.newContext({viewport:{width,height:844},locale:query.includes('locale=ja')?'ja':'en-US'}),page=await context.newPage(),errors=[];page.setDefaultTimeout(8000);page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(push=>{
  if(push==='none'){delete window.Notification;delete window.PushManager;return;}
  class Notification{static permission=push==='on'?'granted':push;static requestPermission=async()=>Notification.permission;}
  Object.defineProperty(window,'Notification',{configurable:true,value:Notification});Object.defineProperty(window,'PushManager',{configurable:true,value:class{}});
  if(push==='on')localStorage.setItem('meal-push-owner','me');
  const subscription=push==='on'?{endpoint:'https://push.invalid/1',toJSON:()=>({endpoint:'https://push.invalid/1'})}:null,registration={pushManager:{getSubscription:async()=>subscription},addEventListener(){},active:{}};
  Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{ready:Promise.resolve(registration),getRegistration:async()=>registration,addEventListener(){},removeEventListener(){},controller:null}});
  const real=matchMedia.bind(window);window.matchMedia=query=>query==='(display-mode: standalone)'?{matches:true,media:query,addEventListener(){},removeEventListener(){}}:real(query);
 },push);
 await page.goto(base+'?'+query);await page.locator('#app main > *').first().waitFor().catch(error=>{throw Error(query+' did not open: '+(errors.join('; ')||error.message));});return{page,errors,close:()=>context.close()};};
const shot=async(page,name)=>{if(!shots)return;await page.evaluate(async()=>{await Promise.all([...document.images].map(image=>{image.loading='eager';return image.decode().catch(()=>{});}));});const {width}=page.viewportSize();await page.setViewportSize({width,height:Math.max(300,await page.evaluate(()=>document.documentElement.scrollHeight))});await page.waitForTimeout(400);fs.mkdirSync(shots,{recursive:true});await page.screenshot({path:`${shots}/${engine}-${name}.png`});};
const top=async locator=>Math.round((await locator.boundingBox()).y),height=async locator=>Math.round((await locator.boundingBox()).height);
const bold=async(_,locale)=>{const {page,close}=await open(`page=1&states=working&locale=${locale}`);await page.locator('[data-meal-waiting] b').first().waitFor();const words=await page.locator('[data-meal-waiting] b').allInnerTexts();await close();return words;};
// The failed meal: what happened, the photo is kept, and three buttons of one kind.
const failed=async(locale,all,m)=>{for(const [query,width,size] of [['',390,'phone'],['',1280,'desktop'],['page=1&',390,'page'],['',320,'narrow']])for(const [state,text] of [['failed',m.nutritionFailedPhoto],['failedTyped',m.nutritionFailedMeal],['failedBusy',m.failureDatabaseBusy]]){
 const {page,errors,close}=await open(`${query}states=${state}&locale=${locale}`,'none',width),box=page.locator('[data-meal-failed]');await box.waitFor();
 assert.equal((await box.locator('p').first().innerText()).trim(),text);assert.equal(await box.locator('p').first().evaluate(node=>getComputedStyle(node).color),'rgb(26, 25, 23)');
 const buttons=box.locator('button,a');assert.deepEqual(await buttons.allInnerTexts(),[m.tryAgain,m.editMeal,m.delete]);
 for(let n=0;n<3;n++){assert.equal(await height(buttons.nth(n)),44);assert.equal(await buttons.nth(n).evaluate(node=>getComputedStyle(node).borderRadius),'8px');}
 assert.equal(new Set(await buttons.evaluateAll(all=>all.map(node=>Math.round(node.getBoundingClientRect().y)))).size,1,'one row');assert.ok(await buttons.last().evaluate(node=>node.getBoundingClientRect().right<=innerWidth-16),'inside the screen');
 await shot(page,`${size}-${state}-${locale}`);await buttons.nth(2).click();assert.deepEqual(await page.evaluate(()=>window.__events),[['delete-post',states[state].id]]);assert.deepEqual(errors,[]);
 if(size==='phone'&&state==='failed'){const p=all.postMenu,sheet=page.getByRole('dialog');await sheet.getByText(p.deletePost,{exact:true}).waitFor();assert.ok((await sheet.innerText()).includes('Lunch with Grandma'));if(locale==='ja')assert.deepEqual(await splitPhrases(page,'[role="dialog"]'),[]);await page.setViewportSize({width:390,height:844});if(shots)await page.screenshot({path:`${shots}/${engine}-delete-sheet-${locale}.png`});await sheet.getByRole('button',{name:p.cancel}).click();await sheet.waitFor({state:'detached'});}
 await close();}};
// On Home the link is an icon beside the bookmark in every state of a meal everyone can see; the meal's page keeps the words.
const link=async(locale,all)=>{const s=all.post.share;for(const width of [390,320]){const {page,errors,close}=await open(`states=working,ready,typed,failed,workingFollowers,readyFollowers&locale=${locale}`,'none',width),card=n=>page.locator('article').nth(n);
 await page.addInitScript(()=>{});await page.evaluate(()=>{Object.defineProperty(navigator,'share',{configurable:true,value:undefined});Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.__copied=text;}}});});
 const seen=[];for(const n of [0,1,2,3]){const button=card(n).getByRole('button',{name:s.copyLink,exact:true});await button.waitFor();const box=await button.boundingBox();assert.deepEqual([box.width,box.height].map(Math.round),[44,44]);assert.equal((await button.innerText()).trim(),'');
  const mark=await card(n).locator('[data-bookmark],button[aria-pressed]').last().boundingBox();seen.push([Math.round(box.x),Math.round(mark.x)]);assert.ok(mark.x>box.x,'the bookmark is last');assert.ok(mark.x+mark.width<=width);}
 assert.equal(new Set(seen.map(String)).size,1,'the same places on every card: '+seen.join(' | '));
 for(const n of [4,5])assert.equal(await card(n).getByRole('button',{name:s.copyLink,exact:true}).count(),0,'no link to a meal for followers');
 await shot(page,`link-${width}-${locale}`);await page.setViewportSize({width,height:844});await card(0).getByRole('button',{name:s.copyLink,exact:true}).click();const toast=page.getByRole('status').filter({hasText:s.linkCopiedToast});await toast.waitFor();assert.match(await page.evaluate(()=>window.__copied),/\/m\/|Ab3dEf5h/);
 if(shots)await page.screenshot({path:`${shots}/${engine}-link-copied-${width}-${locale}.png`});assert.deepEqual(errors,[]);await close();}};
const pushSheet=async(locale,all)=>{const f=all.feed,{page,errors,close}=await open(`states=working&locale=${locale}`,'default');await page.evaluate(()=>window.dispatchEvent(new Event('meal-push-prompt-open')));const sheet=page.getByRole('dialog');await sheet.getByRole('button',{name:f.enableNotifications}).waitFor();if(shots){await page.waitForTimeout(300);await page.screenshot({path:`${shots}/${engine}-push-sheet-${locale}.png`});}
 if(locale==='ja')assert.deepEqual(await splitPhrases(page,'[role="dialog"]'),[]);await sheet.getByRole('button',{name:f.notNow}).click();await sheet.waitFor({state:'detached'});assert.deepEqual(errors,[]);await close();};
// The designer's last points, measured.
const small=async(locale,all)=>{const s=all.post.share;
 for(const state of ['working','ready']){const {page,errors,close}=await open(`page=1&states=${state}&locale=${locale}`),head=page.locator('[data-meal-header]').last();await head.getByRole('button',{name:s.copyLink}).waitFor();await page.getByRole('button',{name:locale==='ja'?/食分の数を編集/:/Edit servings/}).first().waitFor();
  const got=await head.evaluate((node,label)=>{const handle=node.querySelector('[data-i18n-stored=handle]'),button=[...node.querySelectorAll('button')].find(one=>(one.getAttribute('aria-label')??one.textContent).trim()===label||one.textContent.includes(label)),range=document.createRange();range.selectNodeContents([...button.querySelectorAll('[data-action-label]')].find(one=>one.textContent.trim()===label)??button);return{shown:handle.clientWidth,needed:handle.scrollWidth,text:range.getBoundingClientRect().right};},s.copyLink);
  assert.ok(got.needed<=got.shown,`${locale} ${state}: the handle is whole `+JSON.stringify(got));assert.ok(Math.abs(got.text-321)<=4&&got.text<=330,`Copy link ends at the menu `+JSON.stringify(got));
  // Only a handle longer than its room is cut, and the amount beside it never is.
  const long=await head.evaluate(node=>{const handle=node.querySelector('[data-i18n-stored=handle]'),was=handle.textContent;handle.textContent='mei_the_very_long_handle';const amount=handle.nextElementSibling,out={cut:handle.scrollWidth>handle.clientWidth,room:handle.clientWidth,amount:amount.scrollWidth<=amount.clientWidth+1};handle.textContent=was;return out;});
  assert.ok(long.cut&&long.amount&&long.room>=(locale==='en'?90:80),`${locale} ${state} `+JSON.stringify(long));assert.deepEqual(errors,[]);await close();}
 const {page,errors,close}=await open(`states=ready&locale=${locale}`),box=async one=>{const b=await one.boundingBox();return[b.x,b.x+b.width,b.width,b.height].map(Math.round);},icon=page.getByRole('button',{name:s.copyLink,exact:true}),mark=page.locator('[data-bookmark],article button[aria-pressed]').last();await icon.waitFor();
 const a=await box(icon),b=await box(mark);assert.equal(a[1],b[0],'the two 44 px areas touch: '+a+' | '+b);const drawn=await box(icon.locator('svg'));assert.ok(Math.abs((drawn[0]+drawn[1])/2-307.5)<=1.5,'the icon, drawn from 299 to 316 inside its 24 px: '+drawn);
 assert.deepEqual(errors,[]);await close();
 for(const [name,start,last] of [['push',page=>page.evaluate(()=>window.dispatchEvent(new Event('meal-push-prompt-open'))),all.feed.notNow],['delete',page=>page.evaluate(id=>window.dispatchEvent(new CustomEvent('delete-post',{detail:{id,post:window.__posts[0]}})),states.ready.id),null]]){
  const {page,errors,close}=await open(`states=ready&locale=${locale}`,'default');await start(page);const sheet=page.getByRole('dialog');await sheet.locator('button').last().waitFor();await page.waitForTimeout(350);if(last)await sheet.getByRole('button',{name:last}).waitFor();
  const got=await sheet.evaluate(node=>({under:node.getBoundingClientRect().bottom-Math.max(...[...node.querySelectorAll('button')].map(one=>one.getBoundingClientRect().bottom)),wrap:getComputedStyle(node.querySelector('h2')).textWrap||getComputedStyle(node.querySelector('h2')).textWrapStyle,text:node.innerText}));
  assert.equal(Math.round(got.under),24,`${name}: 24 px under the last button`);if(got.wrap)assert.match(got.wrap,/balance/);assert.doesNotMatch(got.text,/[a-z]'[a-z]/i,'curly apostrophes');if(locale==='ja')assert.doesNotMatch(got.text,/。[ \t]+\S/);
  if(name==='delete'){assert.ok(got.text.replaceAll('\u200b','').includes(locale==='ja'?'この食事を削除しますか？':'Delete this meal?'));assert.equal(await sheet.getByRole('button',{name:all.postMenu.deletePost}).evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(176, 42, 45)');}
  assert.deepEqual(errors,[]);await close();}
 // A sheet that leaves the bottom bar usable keeps its last button above the bar on a phone.
 for(const [width,under] of [[390,112],[1280,24]]){const {page,errors,close}=await open(`page=1&states=ready&locale=${locale}`,'none',width);
  await page.locator('[data-meal-header] summary').last().click();await page.getByRole('menuitem',{name:all.postMenu.editCaption}).or(page.getByRole('button',{name:all.postMenu.editCaption})).first().click();
  const sheet=page.getByRole('dialog',{name:all.postMenu.editCaption});await sheet.waitFor();assert.equal(await sheet.evaluate(node=>parseFloat(getComputedStyle(node).paddingBottom)),under,`${width}: room under the sheet's last button`);assert.deepEqual(errors,[]);await close();}};
// The question under the numbers, its answers, and what a refusal looks like.
const thumbsRow=async(locale,all)=>{const p=all.postMenu;for(const [query,width,size] of [['',390,'home'],['',1280,'desktop'],['page=1&',390,'page']]){
 const {page,errors,close}=await open(`${query}states=ready&locale=${locale}`,'none',width),up=page.getByRole('button',{name:p.acceptAnalysis}).first(),down=page.getByRole('button',{name:p.correctAnalysis}).first();
 await up.waitFor();assert.equal(await page.getByText(p.estimateRightQuestion).count(),1,'asked once');for(const thumb of [up,down]){const box=await thumb.boundingBox();assert.deepEqual([box.width,box.height].map(Math.round),[44,44]);}
 const numbers=query?page.getByText(locale==='ja'?/すべて表示/:/Show all/).first():page.getByText(/520 kcal/).last();assert.ok(await top(up)>await top(numbers),'under the numbers');
 if(query)assert.ok(await top(up)<await top(page.getByRole('button',{name:p.reportWrongNumber??/Report a wrong number|数値の間違いを報告/}).first()),'above Report a wrong number');
 await shot(page,`${size}-ready-thumbs-${locale}`);
 if(size!=='desktop'){let fail=true;await page.route('**/api/posts/*/reports',route=>route.fulfill({status:fail?500:200,contentType:'application/json',body:'{}'}));
  await down.click();const sheet=page.getByRole('dialog');await sheet.getByRole('heading',{name:p.estimateWhatWrong}).waitFor();
  const rows=sheet.locator('label').filter({has:page.locator('input')}),first=await rows.nth(1).boundingBox(),input=rows.nth(1).locator('input');assert.equal(Math.round(first.height),52);await page.mouse.click(first.x+first.width-6,first.y+4);assert.equal(await input.isChecked(),true);
  await sheet.getByRole('textbox',{name:p.estimateNoteOptional}).fill('It thought the egg was tofu.');assert.ok((await sheet.innerText()).includes('28/280'));
  await shot(page,`${size}-sheet-${locale}`);const send=sheet.getByRole('button',{name:p.estimateSend});await send.click();const refused=sheet.getByRole('alert');await refused.waitFor();assert.ok(await top(refused)<await top(send));
  assert.equal(await input.isChecked(),true);assert.equal(await sheet.getByRole('textbox').inputValue(),'It thought the egg was tofu.');await shot(page,`${size}-sheet-failed-${locale}`);
  fail=false;await send.click();await sheet.waitFor({state:'detached'});const link=page.getByRole('status').getByRole('link',{name:p.estimateCorrectIt});await link.waitFor();assert.ok((await link.getAttribute('href')).startsWith('/posts/'+states.ready.id));
  assert.equal(await down.getAttribute('aria-pressed'),'true');await shot(page,`${size}-saved-${locale}`);
  await page.reload();await down.click();await rows.first().click();await send.click();await page.getByRole('status').filter({hasText:p.estimateThanksSaved}).waitFor();assert.equal(await page.getByRole('link',{name:p.estimateCorrectIt}).count(),0,'only after a wrong food or amount');}
 assert.deepEqual(errors,[]);await close();}};
// ONLY_PART=waits|answers runs one half, so the halves can run side by side.
const part=process.env.ONLY_PART;
try{
 if(part!=='waits')for(const locale of locales){const all=locale==='ja'?JA:EN;if(part==='small'){await small(locale,all);continue;}await failed(locale,all,all.post);await thumbsRow(locale,all);await link(locale,all);await small(locale,all);await pushSheet(locale,all);}
 if(part!=='answers'&&part!=='small'){
 for(const locale of locales)for(const width of [390,1280]){const m=(locale==='ja'?JA:EN).post,size=width===390?'phone':'desktop';
  const heights=new Set();
  for(const push of ['none','default','denied','on']){
   const {page,errors,close}=await open('states=working,busy,outage,longer,typed&locale='+locale,push,width),block=n=>page.locator('article').nth(n).locator('[data-meal-waiting]');
   await page.getByText(m.waitTakingLonger).first().waitFor();await page.waitForTimeout(300);
   for(const n of [0,1,2,3,4]){const text=await block(n).innerText();heights.add(await height(block(n)));assert.ok(text.startsWith(m.workingOutNutrition),'the same first line in every state');
    assert.doesNotMatch(text,/Usually about|Most finish|通常、\u200b?約|以内に\u200b?終わり/,'no time on Home');assert.equal(await block(n).getByRole('button').count(),0,'nothing to press on Home');assert.ok(!text.includes(m.leaveNotifyPrompt),'no promise without the button');}
   assert.ok((await block(1).innerText()).includes(m.databaseBusy));assert.ok((await block(2).innerText()).includes(m.databaseOutage));assert.ok((await block(3).innerText()).includes(m.waitTakingLonger));
   assert.ok((await block(0).innerText()).includes(m.leaveNotifyBlocked));
   // My own words hold the photo's place, once.
   const typed=page.locator('article').nth(4),tile=await typed.locator('[data-caption-tile]').boundingBox();assert.ok(Math.abs(tile.width-tile.height)<1);assert.equal((await typed.innerText()).split('Lunch with Grandma').length,2,'said once');
   assert.deepEqual(errors,[]);if(push==='none')await shot(page,`home-${size}-${locale}`);await close();
  }
  assert.equal(heights.size,1,`${locale} ${width}: the waiting text has one height, not ${[...heights]}`);
 }
 {const {page,close}=await open('states=typedReady');assert.equal(await page.locator('[data-caption-tile]').count(),0,'the numbers take the place of my words');await close();}
 for(const locale of locales){const m=(locale==='ja'?JA:EN).post,all=locale==='ja'?JA:EN;
  for(const kind of ['','Followers']){const tops={};
   for(const state of ['working','ready']){const {page,errors,close}=await open(`page=1&states=${state+kind}&locale=${locale}`),image=page.locator('img[src*="photo.svg"]').first();
    await page.locator('[data-post-detail-secondary-ready]').waitFor({state:'attached'});await image.waitFor();tops[state]=await top(image);
    const serving=page.getByRole('button',{name:locale==='ja'?/食分の数を編集/:/Edit servings/}).first(),place=page.locator('[data-meal-venue] button');assert.equal(await serving.isDisabled(),state==='working','the amount waits for the first numbers');assert.equal(await place.isDisabled(),state==='working');
    assert.equal(await page.locator('[data-meal-map-control]').count(),1);assert.equal(await page.getByRole('button',{name:new RegExp(all.post.share.shareMeal+'|'+all.post.share.copyLink)}).count(),kind?0:1);
    assert.deepEqual(errors,[]);if(state==='ready'||kind)await shot(page,`page-${state}${kind}-${locale}`);await close();}
   assert.equal(tops.working,tops.ready,`${locale} ${kind}: the photo stays where it is when the numbers arrive`);
  }
  const seen={};
  for(const [name,state,push] of [['time','working','none'],['offer','working','default'],['blocked','working','denied'],['on','working','on'],['busy','busy','none'],['longer','longer','none'],['longerOn','longer','on'],['longerOffer','longer','default']]){
   const {page,errors,close}=await open(`page=1&states=${state}&locale=${locale}`,push),block=page.locator('[data-meal-waiting]');await block.waitFor();
   await page.getByText(name.startsWith('longer')?m.waitTakingLonger:name==='busy'?m.databaseBusy:/Usually about 1\u00a0minute|通常、\u200b?約1分/).waitFor();if(name.toLowerCase().endsWith('offer'))await block.getByRole('button',{name:m.waitTurnOn}).waitFor();if(name==='longer')await block.getByText(m.longerNotifyOff).waitFor();if(name==='longerOn')await block.getByText(m.longerNotifyOn).waitFor();if(name==='on')await block.getByText(m.leaveNotifyOn).waitFor();
   seen[name]=await block.innerText();assert.ok(seen[name].startsWith(m.workingOutNutrition));assert.equal(await block.getByRole('button').count(),name.toLowerCase().endsWith('offer')?1:0);
   if(name==='offer'){const button=block.getByRole('button');await button.scrollIntoViewIfNeeded();const box=await button.boundingBox(),look=await button.evaluate(node=>{const style=getComputedStyle(node);return[style.fontSize,style.fontWeight,style.textDecorationLine];});
    assert.deepEqual(look,['13px','600','underline']);await page.mouse.click(box.x+4,box.y-10);assert.equal(await page.evaluate(()=>window.__events[0]?.[0]),'meal-push-prompt-open','44 px to press');}
   if(name==='blocked')assert.equal(seen[name].split('\n').filter(Boolean).at(-1),m.leaveNotifyBlocked,'one line, no button');
   assert.deepEqual(errors,[]);await shot(page,`page-${name}-${locale}`);await close();
  }
  if(locale==='en'){assert.match(seen.time,/Usually about 1\u00a0minute right now\. Most finish within 3\u00a0minutes\./);assert.doesNotMatch(seen.time,/notification/i);assert.doesNotMatch(seen.longer,/Usually about/);}
  else assert.doesNotMatch(Object.values(seen).join('\n'),/。[ \t]+\S/,'no space after a Japanese full stop');
  const typed=await open(`page=1&states=typed&locale=${locale}`);await typed.page.getByText(/Usually about 1\u00a0minute right now|通常、\u200b?約1分/).waitFor();assert.doesNotMatch(await typed.page.locator('[data-meal-waiting]').innerText(),/Most finish|以内に/,'the same number is not said twice');await typed.close();
  const tips=await open(`page=1&tips=1&states=working&locale=${locale}`);await tips.page.locator('[data-wait-tip]').waitFor();assert.ok(!(await tips.page.locator('[data-meal-waiting]').innerText()).includes(m.leaveNotifyBlocked)&&!(await tips.page.locator('[data-meal-waiting]').innerText()).includes(m.leaveNotifyPrompt),'the first tip already says it');await shot(tips.page,`page-tip-${locale}`);await tips.page.getByRole('button',{name:m.waitTipNext}).click();await shot(tips.page,`page-tip2-${locale}`);await tips.close();
  assert.deepEqual(await bold(typed0=>typed0,locale),locale==='ja'?['1分','3分']:['1\u00a0minute','3\u00a0minutes']);

 }
 }
 console.log(engine+': ok');
}finally{await browser.close();server.close();}
