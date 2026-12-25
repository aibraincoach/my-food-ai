// #2019, Round 112: draws other people's meals before, while and after their numbers arrive, in a real browser.
//   ONLY_ENGINE=chromium|firefox MFA_PLAYWRIGHT_MODULE=<playwright-core/index.mjs> [SHOTS=<folder>] node tests/browser/shared-meal-first-2019.mjs
import assert from 'node:assert/strict';import http from 'node:http';import fs from 'node:fs';import {build} from 'esbuild';import {compile} from '@tailwindcss/node';import {Scanner} from '@tailwindcss/oxide';
const root=new URL('../..',import.meta.url).pathname,engine=process.env.ONLY_ENGINE??'chromium',shots=process.env.SHOTS;
const modules={
 map:'export default ()=>null;',
 'next/link':`import React from 'react';export default ({prefetch,...props})=><a {...props}/>;`,
 'next/navigation':`export const useRouter=()=>({refresh(){},push(){},replace(){}});export const usePathname=()=>'/';export const useSearchParams=()=>new URLSearchParams();`,
};
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {NextIntlClientProvider} from 'next-intl';
import en from './messages/en.json';import ja from './messages/ja.json';import Card from './src/components/social/SharedPostCard.tsx';import Body from './src/components/social/SharedMealBody.tsx';import Grid from './src/components/social/SocialFeed.tsx';import Discover from './src/components/social/Discover.tsx';
const q=new URLSearchParams(location.search),locale=q.get('locale')??'en',cards=window.__cards;
createRoot(document.getElementById('app')).render(<NextIntlClientProvider locale={locale} messages={locale==='ja'?ja:en} timeZone="UTC">{q.get('discover')?<div className="desktop:pl-[232px]"><Discover initialTab="meals" signedIn/></div>:q.get('page')?<Body card={cards[0]} signedIn joined/>:q.get('grid')?<Grid initial={cards} next={null} layout="grid"/>:cards.map(card=><Card key={card.id} card={card} showDate showReactions/>)}</NextIntlClientProvider>);`;
const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',jsx:'automatic',logLevel:'error',alias:{'@':root+'src'},define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_SUPABASE_URL':'"http://127.0.0.1:1"','process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY':'"test"','process.env':'{}'},
 plugins:[{name:'next',setup(api){api.onResolve({filter:/DiscoverMap$/},()=>({path:'map',namespace:'next'}));api.onResolve({filter:/^next\/(link|navigation)$/},({path})=>({path,namespace:'next'}));api.onLoad({filter:/.*/,namespace:'next'},({path})=>({contents:modules[path],loader:'jsx',resolveDir:root}));}}]});
const css=(await compile(fs.readFileSync(root+'src/app/globals.css','utf8'),{base:root+'src/app',onDependency(){}})).build(new Scanner({sources:[{base:root+'src',pattern:'**/*.tsx',negated:false}]}).scan());
const item={id:'i1',name:'Fried rice',portion_text:'1 plate',portion_grams:300,calories:520,protein_g:14,carbs_g:70,fat_g:18,fibre_g:3,sugar_g:4,sodium_mg:900,micronutrients:[]};
const make=(id,more)=>({id,handle:'mei',avatar_url:null,eaten_at:'2026-12-25T12:00:00Z',caption:'Lunch with Grandma',visibility:'everyone',photos:[{url:'/photo.svg',width:800,height:800,not_eaten:false}],pending_photos:[],items:[],like_count:0,comment_count:0,liked_by_me:false,follow_state:'accepted',...more});
const frame=[{width:800,height:800}],id=n=>`00000000-0000-4000-8000-00000000000${n}`;
const states={
 photo:make(id(1),{numbers:'coming'}),typed:make(id(2),{numbers:'coming',photos:[]}),checking:make(id(3),{numbers:'coming',photos:[],pending_photos:frame}),
 none:make(id(4),{numbers:'none'}),updating:make(id(5),{numbers:'updating',items:[item]}),ready:make(id(6),{numbers:'ready',items:[item]}),
};
let answers={},asked=[];
const server=http.createServer((request,response)=>{
 const url=new URL(request.url,'http://x'),send=(type,body,status=200)=>{response.writeHead(status,{'Content-Type':type});response.end(body);};
 if(url.pathname==='/app.js')return send('text/javascript',bundle.outputFiles[0].text);if(url.pathname==='/app.css')return send('text/css',css);
 if(url.pathname==='/photo.svg')return send('image/svg+xml','<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="800" height="800" fill="#c9a36b"/><circle cx="400" cy="400" r="260" fill="#f4ead8"/></svg>');
 if(url.pathname.endsWith('/replies'))return send('application/json','{"replies":[],"next":null}');
 if(url.pathname==='/api/discover')return send('application/json',JSON.stringify({next:null,items:url.searchParams.get('tab')==='people'?[]:[states.updating,{...states.updating,id:id(7),items:[{...item,calories:123456789012345678}]},states.ready]}));
 if(url.pathname.startsWith('/api/social/')){asked.push(url.pathname+url.search);const card=answers[url.pathname.split('/').pop()];return card?send('application/json',JSON.stringify({card})):send('application/json','{}',404);}
 if(url.pathname!=='/')return send('text/plain','',404);
 const cards=(url.searchParams.get('states')??'photo').split(',').map(name=>states[name]);
 send('text/html','<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app.css"><body><div id="app"></div><script>window.__cards='+JSON.stringify(cards)+'</script><script src="/app.js"></script>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await(await import(process.env.MFA_PLAYWRIGHT_MODULE))[engine].launch(engine==='chromium'?{args:['--no-sandbox']}:{});
const base=`http://127.0.0.1:${server.address().port}/`;
const open=async(query,{clock=false}={})=>{const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.on('pageerror',error=>errors.push(error.message));if(clock)await page.clock.install();await page.goto(base+'?'+query);await page.locator('#app > *').first().waitFor();return{page,errors};};
const shot=async(page,name)=>{if(shots){fs.mkdirSync(shots,{recursive:true});await page.evaluate(()=>Promise.all([...document.images].map(image=>{image.loading='eager';return image.decode().catch(()=>{});})));await page.screenshot({path:`${shots}/${engine}-${name}.png`,fullPage:true});}};
const T={en:{photo:'The photo is on its way',coming:'Nutrition is on its way',updating:'Updating'},ja:{photo:'写真を準備中です',coming:'栄養情報はまもなく表示されます',updating:'更新中'}};
try{
 for(const locale of ['en','ja']){
  const {page,errors}=await open('states=photo,typed,checking,none,updating,ready&locale='+locale);
  const cards=page.locator('article'),textOf=async n=>(await cards.nth(n).innerText());await cards.nth(5).waitFor();
  const words=await Promise.all([0,1,2,3,4,5].map(textOf));
  for(const n of [0,1,2])assert.ok(words[n].includes(T[locale].coming),`${locale} ${n} says the numbers are coming`);
  for(const n of [0,1,2,3])assert.doesNotMatch(words[n],/kcal|calor|カロリー|\b0\b.*(g|mg)/i,`${locale} ${n} shows no total`);
  assert.ok(!words[3].includes(T[locale].coming));assert.ok(words[4].includes(T[locale].updating)&&words[4].includes('520'));assert.ok(words[5].includes('520')&&!words[5].includes(T[locale].updating));
  const box=async(n,selector)=>cards.nth(n).locator(selector).first().boundingBox();
  const [tile,pending]=[await box(1,'[data-caption-tile]'),await box(2,'[data-pending-photo]')];
  for(const {width,height} of [tile,pending])assert.ok(Math.abs(width-390)<1&&Math.abs(height-390)<1,'as high as a photo');
  const place=cards.nth(2).locator('[data-pending-photo]');await place.getByText(T[locale].photo,{exact:true}).waitFor();
  assert.deepEqual(await place.locator('span').evaluate(ring=>{const style=getComputedStyle(ring);return[ring.offsetWidth,ring.offsetHeight,style.borderTopWidth,ring.nextElementSibling.offsetTop-ring.offsetTop-24,style.animationName==='none'];}),[24,24,'3px',10,false]);
  assert.ok(Math.abs((await cards.nth(4).boundingBox()).height-(await cards.nth(5).boundingBox()).height)<.5,'as tall while the numbers are worked out again');
  assert.equal(await cards.nth(1).getByText('Lunch with Grandma').count(),1,'typed words once, not twice');
  for(let n=0;n<6;n++)assert.ok(await cards.nth(n).getByRole('button').count()>0,`${n} can be liked`);
  assert.deepEqual(errors,[]);await shot(page,'home-'+locale);await page.close();
 }
 {// The numbers arrive by themselves, and nothing moves.
  asked=[];answers={[id(1)]:{...states.photo,numbers:'ready',items:[item],pending_photos:[]}};
  const {page,errors}=await open('states=photo,none',{clock:true}),first=page.locator('article').first(),second=page.locator('article').nth(1);
  const before=[await first.boundingBox(),await second.boundingBox()];
  await page.clock.runFor(10_000);assert.equal(asked.length,0,'not asked at once');await page.clock.runFor(6_000);
  await first.getByText(/520/).first().waitFor();await page.clock.runFor(1_000);
  const after=[await first.boundingBox(),await second.boundingBox()];assert.deepEqual(after,before,'the card and the one below stay where they were');
  await page.clock.runFor(400_000);assert.deepEqual(asked,[`/api/social/${id(1)}?unfinished=1`],'one answer is enough; a meal without a result isn\'t asked about');assert.deepEqual(errors,[]);await page.close();
 }
 for(const query of ['states=photo','states=photo&page=1'])for(const calm of [false,true]){// Numbers fade in; a wait that ends without them closes its box. With reduced motion both happen at once.
  for(const [word,items] of [['ready',[item]],['none',[]]]){
   answers={[id(1)]:{...states.photo,numbers:word,items}};const {page,errors}=await open(query,{clock:true});if(calm)await page.emulateMedia({reducedMotion:'reduce'});
   const box=page.locator('[data-shared-numbers]').first();await box.waitFor();const high=(await box.boundingBox()).height;
   await page.evaluate(()=>{window.__moves=[];document.addEventListener('transitionrun',event=>window.__moves.push(event.propertyName+' '+getComputedStyle(event.target).transitionDuration.split(',')[0]));});
   await page.clock.runFor(16_000);await page.locator(`[data-shared-numbers="${word}"]`).first().waitFor({state:'attached'});await page.waitForTimeout(350);
   const moves=await page.evaluate(()=>window.__moves);
   if(word==='ready'){assert.deepEqual(moves.filter(move=>move.startsWith('opacity')),calm?[]:['opacity 0.2s'],query);assert.ok((await box.boundingBox()).height>=high);}
   else{assert.equal(moves.filter(move=>move==='grid-template-rows 0.2s').length,calm?0:1,query+' '+moves);assert.equal((await box.boundingBox()).height,0);}
   assert.deepEqual(errors,[]);await page.close();
  }
 }
 {// A meal that stays unfinished is asked about four times, never for ever.
  asked=[];answers={[id(1)]:states.photo};const {page}=await open('states=photo',{clock:true});
  for(let n=0;n<40;n++){await page.clock.runFor(10_000);await new Promise(resolve=>setTimeout(resolve,25));}
  assert.equal(asked.length,4);await page.close();
 }
 {// Signed out in the meantime, or no longer shared: it stops after the first answer.
  asked=[];answers={};const {page}=await open('states=photo',{clock:true});
  for(let n=0;n<30;n++){await page.clock.runFor(10_000);await new Promise(resolve=>setTimeout(resolve,20));}
  assert.equal(asked.length,1);await page.close();
 }
 for(const locale of ['en','ja'])for(const width of [320,1024]){// Discover's narrowest cards: a long total is shortened, "Updating" never is.
  const {page,errors}=await open('discover=1&locale='+locale);await page.setViewportSize({width,height:900});const cards=page.locator('article');await cards.nth(2).waitFor();
  const parts=await cards.evaluateAll(all=>all.map(card=>{const line=card.querySelector('[data-discover-total]'),word=line.parentElement.querySelector('[role=status]'),row=line.parentElement.getBoundingClientRect(),box=node=>node.getBoundingClientRect();
   if(!word)return{high:box(card).height,word:null};const range=document.createRange();range.selectNodeContents(word);const text=range.getBoundingClientRect(),style=getComputedStyle(word);
   return{high:box(card).height,word:word.textContent,cut:line.scrollWidth>line.clientWidth,free:text.left-box(line).right,right:Math.abs(text.right-row.right)<1,whole:word.scrollWidth<=word.clientWidth&&text.height<24,look:[style.fontSize,style.fontWeight,style.color].join(' ')};}));
  for(const n of [0,1]){const {word,free,right,whole,look,cut}=parts[n];assert.deepEqual([word,right,whole,cut,look],[T[locale].updating,true,true,n===1,'12px 400 rgb(110, 106, 99)'],locale+width);assert.ok(free>=8,'8 px free, not '+free);}
  assert.equal(parts[2].word,null);assert.ok(Math.abs(parts[0].high-parts[2].high)<.5,'as tall as a finished one');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if(width===1024&&locale==='ja'){// The empty people panel breaks between phrases only.
   const panel=page.getByRole('status').filter({hasText:'全員'});await panel.waitFor();
   const lines=await panel.locator('h2,p').evaluateAll(all=>all.map(node=>{const text=node.firstChild,range=document.createRange(),lines=[];let top=null;for(let n=0;n<text.length;n++){if(text.data[n]==='\u200b')continue;range.setStart(text,n);range.setEnd(text,n+1);const y=Math.round(range.getBoundingClientRect().top);if(y!==top){lines.push('');top=y;}lines[lines.length-1]+=text.data[n];}return{lines,phrases:text.data.split('\u200b')};}));
   assert.equal(lines.length,2);
   for(const {lines:drawn,phrases} of lines){const ends=phrases.map((_,n)=>phrases.slice(0,n+1).join(''));let read='';for(const line of drawn){read+=line;assert.ok(ends.includes(read),'a line ends inside a phrase: '+drawn.join(' / '));}}}
  assert.deepEqual(errors,[]);await shot(page,`discover-${width}-${locale}`);await page.close();
 }
 {// The meal page: photo, poster, reactions, numbers, replies, foods last.
  answers={};const {page,errors}=await open('states=ready&page=1');await page.getByText('Fried rice').last().waitFor();
  const top=async locator=>(await locator.boundingBox()).y,order=[await top(page.locator('article img').first()),await top(page.locator('[data-i18n-stored="handle"]').first()),await top(page.getByRole('button',{name:/like/i}).first()),await top(page.locator('[data-shared-numbers]')),await top(page.getByText('Fried rice').last())];
  assert.deepEqual(order,[...order].sort((a,b)=>a-b),'order of the page '+order);assert.ok((await page.locator('[data-shared-numbers]').boundingBox()).height>=64);assert.deepEqual(errors,[]);await shot(page,'page-ready');await page.close();
  const waiting=await open('states=typed&page=1');await waiting.page.getByText(T.en.coming).waitFor();assert.ok((await waiting.page.locator('[data-shared-numbers]').boundingBox()).height>=64);await shot(waiting.page,'page-coming');
  const none=await open('states=none&page=1');for(const {page:drawn} of [waiting,none]){const day=await drawn.locator('article time').last().boundingBox(),line=await drawn.locator('#meal-comments').boundingBox();assert.ok(Math.abs(line.y-day.y-day.height-12)<1,'12 px between the day and the line '+(line.y-day.y-day.height));}await none.page.close();await waiting.page.close();
 }
 {// On the meal page, someone reading the comments isn't moved when the numbers and the foods arrive.
  answers={[id(1)]:{...states.ready,id:id(1)}};const {page,errors}=await open('states=photo&page=1',{clock:true}),comments=page.getByRole('heading',{name:'Comments'});
  await comments.waitFor();await page.evaluate(()=>window.scrollTo(0,200));const before=await comments.boundingBox();
  await page.clock.runFor(16_000);await page.getByText('Fried rice').last().waitFor();await page.clock.runFor(1_000);
  assert.deepEqual(await comments.boundingBox(),before,'the comments stay where they were');assert.deepEqual(errors,[]);await page.close();
 }
 {const {page}=await open('states=photo,typed,checking,none,updating,ready&grid=1');assert.doesNotMatch(await page.locator('[data-shared-grid]').innerText(),/kcal|\b0\b|way/i,'no badge and no zero in the grid');await shot(page,'grid');await page.close();}
 console.log(engine+': ok');
}finally{await browser.close();server.close();}
