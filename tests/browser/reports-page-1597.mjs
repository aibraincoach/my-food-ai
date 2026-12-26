// #1597: the admin Reports page as RT and an admin who isn't the owner see it, rendered on the server with made-up answers.
//   ONLY_ENGINE=chromium|firefox MFA_PLAYWRIGHT_MODULE=<playwright-core/index.mjs> [SHOTS=<folder>] node tests/browser/reports-page-1597.mjs
import assert from 'node:assert/strict';import http from 'node:http';import fs from 'node:fs';import {createRequire} from 'node:module';import {build} from 'esbuild';import {compile} from '@tailwindcss/node';import {Scanner} from '@tailwindcss/oxide';
const root=new URL('../..',import.meta.url).pathname,engine=process.env.ONLY_ENGINE??'chromium',shots=process.env.SHOTS;
const modules={'server-only':'','next/link':`import React from 'react';export default ({prefetch,scroll,...props})=><a {...props}/>;`,
 'next/server':'export const connection=async()=>{};','next-intl/server':`export const getTimeZone=async()=>'Asia/Kuala_Lumpur';`,
 '@/lib/brand':`export const APP_NAME='No Excuses Food App';`,
 '@/lib/admin/owner':`export const requireOwner=async()=>({user:{id:'u',email:'owner@example.com'},role:globalThis.__case.role});`,
 '@/lib/admin/console':`export const readUnopenedReportCount=async()=>6;`,
 '@/lib/admin/content':`export const readAdminReportLists=async(down,numbers)=>{const cut=(rows,limit)=>({rows:rows.slice(0,limit),more:rows.length>limit});return{down:cut(globalThis.__case.down,down),numbers:cut(globalThis.__case.numbers,numbers)};};export const readAdminFeedbackTotals=async()=>globalThis.__case.totals;`,
 '@/lib/posts/wait-stats':`export const readWaitTimes=async()=>({photo:{kind:'photo',count:90,medianMs:60000,p90Ms:180000},typed:{kind:'typed',count:40,medianMs:20000,p90Ms:45000}});`};
const names=Object.keys(modules).map(name=>name.replace(/[/.]/g,'\\$&')).join('|');
const out=(await build({stdin:{contents:`import React from 'react';import {renderToPipeableStream} from 'react-dom/server';import {PassThrough} from 'node:stream';import Page from './src/app/admin/reports/page.tsx';
module.exports=params=>new Promise((done,fail)=>{let html='';const sink=new PassThrough();sink.on('data',part=>html+=part).on('end',()=>done(html));const stream=renderToPipeableStream(<Page searchParams={Promise.resolve(params)}/>,{onAllReady(){stream.pipe(sink);},onError:fail});});`,resolveDir:root,loader:'jsx'},
 bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',logLevel:'error',alias:{'@':root+'src'},define:{'process.env.NODE_ENV':'"production"'},
 plugins:[{name:'stand-ins',setup(api){api.onResolve({filter:new RegExp('^('+names+')$')},({path})=>({path,namespace:'stand-in'}));api.onLoad({filter:/.*/,namespace:'stand-in'},({path})=>({contents:modules[path],loader:'jsx',resolveDir:root}));}}]})).outputFiles[0].text;
const holder={exports:{}};new Function('module','exports','require',out)(holder,holder.exports,createRequire(import.meta.url));const render=holder.exports;
const css=(await compile(fs.readFileSync(root+'src/app/globals.css','utf8'),{base:root+'src/app',onDependency(){}})).build(new Scanner({sources:[{base:root+'src',pattern:'**/*.{ts,tsx}',negated:false}]}).scan());
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),row=(n,handle,more)=>({id:id(n),post_id:id(1000+n),user_id:id(2000+n),handle,reason:'none',reasons:[],note:'',created_at:new Date(Date.UTC(2026,11,25,2,60-n)).toISOString(),analysis_duration_ms:58_000,meal_kind:'photo',meal_caption:'Lunch',meal_deleted:false,photo_id:id(3000+n),...more});
const down=[row(1,'ayu_t',{reasons:['wrong_food'],note:'It thought the egg was tofu.',analysis_duration_ms:68_000,meal_caption:'Breakfast at home'}),
 row(2,'leo.cooks',{reasons:['too_slow'],analysis_duration_ms:271_000}),row(3,'hana.k',{reasons:['too_slow','wrong_numbers'],note:'Half the rice was left.',analysis_duration_ms:202_000,meal_caption:'Fried rice'}),
 row(4,'sam_r',{id:null}),row(5,'mika_h',{reasons:['confusing'],note:"Couldn't find where to change the amount.",analysis_duration_ms:80_000}),
 row(6,'ken.s',{reasons:['wrong_food','other'],note:'There were two dishes in the photo and it only listed the noodles, not the gyoza on the side plate.',analysis_duration_ms:106_000}),
 row(7,'haru_k',{reasons:['too_slow'],note:'A typed meal took longer than a photo.',analysis_duration_ms:52_000,meal_kind:'typed',photo_id:null,meal_caption:'Rice ball and tea'}),
 row(8,'mei',{reasons:['other'],analysis_duration_ms:null,meal_deleted:true,photo_id:null}),...Array.from({length:22},(_,n)=>row(9+n,'person_'+(n+1),{reasons:['too_slow']}))];
const numbers=[row(51,'ayu_t',{reason:'high',note:'It says 900 kcal for one egg.'}),row(52,'leo.cooks',{reason:'wrong_food'})];
const totals=[[7,184,37,14,19,6,9],[30,702,151,48,83,27,31]].flatMap(([days,...counts])=>['thumbs_up','thumbs_down','too_slow','data_wrong','other_reason','no_reason'].map((key,n)=>({days,key,count:counts[n]})));
const cases={owner:{role:'owner',down,numbers,totals},admin:{role:'admin',down,numbers,totals:[]},empty:{role:'owner',down:[],numbers:[],totals:[]}};
const server=http.createServer(async(request,response)=>{const url=new URL(request.url,'http://x'),send=(type,body)=>{response.writeHead(200,{'Content-Type':type});response.end(body);};
 if(url.pathname==='/app.css')return send('text/css',css);if(url.pathname.startsWith('/api/admin/meals/'))return send('image/svg+xml','<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#c9a36b"/><circle cx="48" cy="48" r="30" fill="#f4ead8"/></svg>');
 if(url.pathname==='/favicon.ico')return send('text/plain','');
 globalThis.__case=cases[url.searchParams.get('case')??'owner'];send('text/html','<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app.css"><body>'+await render(Object.fromEntries(url.searchParams)));});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await(await import(process.env.MFA_PLAYWRIGHT_MODULE))[engine].launch(engine==='chromium'?{args:['--no-sandbox']}:{}),base=`http://127.0.0.1:${server.address().port}/admin/reports`;
try{for(const [size,width] of [['desktop',1280],['phone',390]])for(const name of ['owner','admin','empty']){
 const page=await(await browser.newContext({viewport:{width,height:900}})).newPage(),shot=async part=>{if(!shots)return;await page.evaluate(()=>Promise.all([...document.images].map(image=>{image.loading='eager';return image.decode().catch(()=>{});})));fs.mkdirSync(shots,{recursive:true});await page.screenshot({path:`${shots}/${engine}-reports-${size}-${name}${part}.png`,fullPage:true});};
 await page.goto(base+'?case='+name);const phone=size==='phone',rows=page.locator(phone?'[data-report-card]':'[data-report-row]');await page.getByRole('heading',{name:'Reports',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'the page itself does not scroll sideways');
 const strip=page.getByText('One thumbs-down can have several reasons');assert.equal(await strip.count(),name==='admin'?0:1,'only the owner is told the totals');assert.equal(await page.getByText('The totals could not be read.').count(),0);
 if(name==='empty'){await page.getByText('No thumbs-down yet.').waitFor();await page.getByText('No wrong-number reports yet.').waitFor();await shot('');await page.close();continue;}
 if(phone){// Nothing on a phone has to be moved sideways, and every report's meal opens with a thumb.
  assert.equal(await page.locator('table').evaluateAll(nodes=>nodes.some(node=>node.getClientRects().length)),false,'no table on a phone');
  assert.deepEqual(await page.locator('main *').evaluateAll(nodes=>nodes.filter(node=>node.getClientRects().length&&node.getBoundingClientRect().right>innerWidth+.5).map(node=>node.outerHTML.slice(0,120))),[]);
  const open=await rows.nth(0).getByRole('link',{name:'Open meal'}).evaluate(node=>node.parentElement.getBoundingClientRect().height);assert.ok(open>=43.5,'Open meal '+open);
  const head=rows.nth(0).locator('p').first();assert.match(await head.innerText(),/^@ayu_t\s+Dec 25/);
  // The meal's own words, under the handle and before the reasons.
  const meal=rows.nth(0).locator('[data-report-meal]');assert.equal(await meal.innerText(),'Breakfast at home');assert.deepEqual(await meal.evaluate(node=>{const s=getComputedStyle(node);return[s.fontSize,s.color];}),['13px','rgb(26, 25, 23)']);assert.ok((await meal.boundingBox()).y<(await rows.nth(0).locator('li').first().boundingBox()).y&&(await meal.boundingBox()).y>(await head.boundingBox()).y);assert.equal(await rows.nth(7).locator('[data-report-meal]').count(),0,'a removed meal has no words');
  if(name==='owner'){const blocks=page.locator('[data-totals-block]');assert.equal(await blocks.count(),2);assert.deepEqual(await blocks.nth(0).locator('dt').allInnerTexts(),['Thumbs up','Thumbs down','Too slow','Data wrong','Other','No reason']);assert.deepEqual((await blocks.nth(0).locator('dd').allInnerTexts()).map(text=>text.replace(/\s+/g,' ')),['184','37 17% of answers','14','19','6','9']);
   assert.deepEqual(await blocks.nth(0).getByText('184',{exact:true}).evaluate(node=>{const s=getComputedStyle(node);return[s.fontSize,s.fontWeight];}),['24px','300']);}
 }
 assert.equal(await rows.count(),25);assert.equal(await page.locator(phone?'[data-number-report-card]':'[data-number-report-row]').count(),2);
 if(name==='owner'&&!phone){const table=page.locator('table').first();assert.deepEqual((await table.locator('thead').innerText()).split(/\s*[\t\n]\s*/).filter(Boolean),['Thumbs up','Thumbs down','Too slow','Data wrong','Other','No reason']);
  assert.match(await table.innerText(),/37\s*17% of answers/);const big=table.getByText('184',{exact:true});assert.deepEqual(await big.evaluate(node=>{const s=getComputedStyle(node);return[s.fontSize,s.fontWeight,s.color];}),['24px','300','rgb(26, 25, 23)']);}
 const slow=rows.nth(1);assert.match(await slow.innerText(),/4 min 31 s\s*Photo · slower than 9 in 10/);assert.doesNotMatch(await rows.nth(0).innerText(),/slower/);assert.match(await rows.nth(3).innerText(),/No reason/);
 assert.deepEqual(await rows.nth(2).locator('li').allInnerTexts(),['Too slow','Wrong amount or numbers']);
 const tile=await rows.nth(0).locator('img').boundingBox();assert.deepEqual([tile.width,tile.height].map(Math.round),[48,48]);assert.equal(await rows.nth(6).locator('img').count(),0,'a typed meal has a pencil');
 // No word is cut in the middle: every cell is as wide as its longest word.
 assert.equal(await rows.nth(7).locator('span',{hasText:'Meal removed'}).last().evaluate(cell=>{const range=document.createRange();range.selectNodeContents(cell);return new Set([...range.getClientRects()].map(rect=>Math.round(rect.top))).size;})<=2,true,'Meal removed: two words, at most two lines');assert.equal(await rows.nth(7).getByRole('link').count(),0,'a removed meal has nothing to open');
 for(const [what,cell] of [['the date',rows.nth(0).locator('time')],['a reason',rows.nth(2).locator('li').last()]])assert.ok(await cell.evaluate(node=>{const range=document.createRange();range.selectNodeContents(node);return new Set([...range.getClientRects()].map(rect=>Math.round(rect.top))).size;})<=(what==='the date'?2:1),what+' is not broken up');
 if(size==='desktop')assert.equal(await page.locator('table').nth(name==='owner'?1:0).evaluate(node=>node.scrollWidth<=node.parentElement.clientWidth),true,'the list fits at 1280');
 // Everything in a row starts on one line.
 if(!phone){const line=async locator=>{const box=await locator.evaluate(node=>{const range=document.createRange();range.selectNodeContents(node);const r=range.getClientRects()[0];return r.top+r.height/2;});return box;};
 const person=await line(rows.nth(1).locator('td').nth(1)),open=await line(rows.nth(1).getByRole('link',{name:'Open meal'}));assert.ok(Math.abs(person-open)<=1,'Open meal sits on the line of the row');}
 assert.equal(await rows.nth(3).getByRole('link').getAttribute('href'),'/admin/posts/'+id(1004));
 await shot('');await page.getByRole('link',{name:'Show more'}).click();await page.waitForURL(/down=50/);if(name==='owner'){assert.equal(await rows.count(),30);assert.equal(await page.getByRole('link',{name:'Show more'}).count(),0);assert.equal(await rows.nth(0).getByRole('link').getAttribute('href'),'/admin/reports/'+id(1)+'?down=50');}
 await page.close();}
 console.log(engine+': ok');
}finally{await browser.close();server.close();}
