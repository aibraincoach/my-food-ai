// #141 and #142 dictation in the comment box, and #896 the day rings after a change of time zone: real components, real browser, a fake microphone.
// MFA_PLAYWRIGHT_MODULE=… ONLY_ENGINE=chromium|firefox node tests/browser/dictation-days.mjs   (CLAIMS_SOURCE=/other/checkout draws that one)
import assert from 'node:assert/strict';import fs from 'node:fs/promises';import http from 'node:http';import path from 'node:path';
import {build} from 'esbuild';
const here=path.resolve(import.meta.dirname,'../..'),source=path.resolve(process.env.CLAIMS_SOURCE??here),engine=process.env.ONLY_ENGINE??'chromium';
const playwright=await import(process.env.MFA_PLAYWRIGHT_MODULE??'playwright');
const page=`
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {NextIntlClientProvider} from 'next-intl';
import en from '@/../messages/en.json';import CommentComposer from '@/components/CommentComposer';import DayRings from '@/components/DayRings';
// A microphone that hears a steady tone. The recorder answers Stop only when window.answers says so.
class Node{constructor(){this.port={onmessage:null,postMessage:()=>{window.port=this.port;if(window.answers)setTimeout(()=>window.answer(),20);}};}connect(){}disconnect(){}}
window.answer=()=>{window.port.onmessage?.({data:{samples:new Float32Array(4096).fill(0.4)}});window.port.onmessage?.({data:{stopped:true}});};
window.AudioWorkletNode=Node;window.AudioContext=class{sampleRate=16000;destination={};audioWorklet={addModule:async()=>{}};async resume(){}async close(){}createMediaStreamSource(){return new Node();}createAnalyser(){return{fftSize:512,getFloatTimeDomainData(){},connect(){},disconnect(){}};}};
Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>({getTracks:()=>[{stop(){window.released=true;}}]})}});
const zone=Intl.DateTimeFormat().resolvedOptions().timeZone,none=[];
function Rings(){const [now,setNow]=useState(zone);window.zone=setNow;return <DayRings ownerId="me" days={none} totals={none} today="2026-01-20" zone={now} zoneKnown earliest="2025-11-01"/>;}
createRoot(document.getElementById('app')).render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">{location.hash==='#days'?<Rings/>:<CommentComposer postId="meal" onPosted={()=>{window.posted=true;}}/>}</NextIntlClientProvider>);`;
const stub=`const router={push(){},refresh(){},replace(){},prefetch(){}};export const useRouter=()=>router;export const usePathname=()=>'/';const params=new URLSearchParams(location.search);export const useSearchParams=()=>params;export const useParams=()=>({});export const redirect=()=>{};export const notFound=()=>{};`;
const out=await build({stdin:{contents:page,loader:'tsx',resolveDir:here},bundle:true,write:false,format:'esm',platform:'browser',jsx:'automatic',nodePaths:[here+'/node_modules'],logLevel:'error',
 define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_SUPABASE_URL':'"http://127.0.0.1:9"','process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY':'"test"','process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY':'"test"','process.env':'{}'},
 plugins:[{name:'source',setup(b){b.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'stub'}));b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:stub}));
  // A link to the address already open does nothing, as in the app.
  b.onResolve({filter:/^@\/components\/DeferredPrefetchLink$|^next\/link$/},()=>({path:'link',namespace:'link'}));b.onLoad({filter:/.*/,namespace:'link'},()=>({resolveDir:here,loader:'jsx',contents:`export default function Link({prefetch,href,children,...rest}){return <a href={href} {...rest} onClick={event=>event.preventDefault()}>{children}</a>}`}));
  b.onResolve({filter:/^@\/components\/(ThumbsFeedback|LiveNutritionCard|CaptionCard)$/},()=>({path:'empty',namespace:'empty'}));b.onResolve({filter:/^\.\/LiveNutritionCard$/},()=>({path:'empty',namespace:'empty'}));b.onLoad({filter:/.*/,namespace:'empty'},()=>({contents:'export default ()=>null'}));
  b.onResolve({filter:/^@\/lib\/supabase\/client$/},()=>({path:'client',namespace:'client'}));b.onLoad({filter:/.*/,namespace:'client'},()=>({contents:`const session={user:{id:'viewer-id'}},row={select:()=>row,eq:()=>row,maybeSingle:async()=>({data:{handle:'viewer',avatar_media_id:null}})};
   export const createClient=()=>({auth:{getSession:async()=>({data:{session}}),getUser:async()=>({data:{user:session.user}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},from:()=>row});`}));
  b.onResolve({filter:/^@\//},args=>b.resolve('./'+args.path.slice(2),{resolveDir:source+'/src',kind:args.kind}));
  // One copy of React and the other packages, whichever checkout is drawn.
  if(source!==here)b.onResolve({filter:/^(?:[^./@]|@[^/])/},args=>args.resolveDir.startsWith(source)?b.resolve(args.path,{resolveDir:here,kind:args.kind}):undefined);}}]});
const server=http.createServer((request,response)=>{response.setHeader('content-type',request.url==='/app.js'?'text/javascript':'text/html');response.end(request.url==='/app.js'?out.outputFiles[0].text:'<!doctype html><meta name="viewport" content="width=device-width"><div id="app"></div><script type="module" src="/app.js"></script>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port,results=[];
const browser=await playwright[engine].launch(engine==='chromium'?{args:['--no-sandbox']}:{});
async function claim(name,hash,run){
 const tab=await browser.newPage({viewport:{width:390,height:844},timezoneId:'UTC'}),errors=[],sent=[],months=[];tab.setDefaultTimeout(9000);tab.on('pageerror',error=>errors.push(error.message));
 await tab.route('**/api/**',async route=>{const at=new URL(route.request().url());
  if(at.pathname==='/api/transcribe')return route.fulfill({json:{transcript:'word '.repeat(900).trim()}});
  if(at.pathname==='/api/days'){const zone=at.searchParams.get('tz'),month=at.searchParams.get('month');months.push(zone+' '+month);if(zone==='UTC'&&month==='2025-12'&&tab.holdOld)await tab.holdOld;
   return route.fulfill({json:{days:[{day:month==='2025-12'?'2025-12-25':month+'-10',kcal:zone==='UTC'?111:222,ready:1,pending:0,missing:0,posts:1}]}});}
  sent.push(route.request().postDataJSON());return route.fulfill({json:{comment:{id:'c',author:'user',body:'x',created_at:'2026-01-01T00:00:00Z'}}});});
 try{await tab.goto(url+'/'+hash);await run(tab,sent,months);assert.deepEqual(errors,[]);results.push([name,'pass']);}
 catch(error){results.push([name,'FAIL '+[...errors,...String(error.message).split('\n').slice(0,4)].join(' ')]);}finally{await tab.close();}
}
const speak=async(tab,answers)=>{await tab.evaluate(value=>{window.answers=value;},answers);const mic=tab.locator('button[aria-pressed]');await mic.click();await tab.waitForFunction(()=>document.querySelector('button[aria-pressed=true]'));await mic.click();};
try{
 await Promise.all([
  claim('141: a recorder that never answers lets go after 5 seconds, says so, and a late answer changes nothing','',async(tab,sent)=>{
   await tab.locator('#comment-field').fill('typed first');await speak(tab,false);await tab.getByRole('alert').waitFor({timeout:8000});
   assert.equal(await tab.evaluate(()=>window.released),true);assert.equal(await tab.locator('button[type=submit]').isEnabled(),true);assert.equal(await tab.locator('button[aria-pressed]').isEnabled(),true);
   await tab.evaluate(()=>window.answer());await tab.waitForTimeout(400);assert.equal(await tab.locator('#comment-field').inputValue(),'typed first');
   await tab.locator('button[type=submit]').click();await tab.waitForFunction(()=>window.posted);assert.equal(sent[0].text,'typed first');}),
  claim('142: long dictation is kept whole, not sent, and the box says how much to remove','',async(tab,sent)=>{
   await tab.locator('#comment-field').fill('start');await speak(tab,true);await tab.waitForFunction(()=>document.getElementById('comment-field').value.length>1000);
   const whole='start '+'word '.repeat(900).trim();assert.equal(await tab.locator('#comment-field').inputValue(),whole);
   await tab.getByText('Remove '+(whole.length-4000)+' characters to send this.').waitFor();assert.equal(await tab.locator('button[type=submit]').isDisabled(),true);
   await tab.locator('#comment-field').press('Enter');await tab.waitForTimeout(200);assert.deepEqual(sent,[]);
   await tab.locator('#comment-field').fill(whole.slice(0,4000));await tab.locator('button[type=submit]').click();await tab.waitForFunction(()=>window.posted);assert.equal(sent[0].text.length,4000);}),
  claim('896: after a change of time zone, older days are read again and a late old answer is ignored','#days',async(tab,sent,months)=>{
   let release;tab.holdOld=new Promise(done=>{release=done;});
   await tab.locator('nav').dispatchEvent('pointerdown');await tab.waitForFunction(()=>/111/.test(document.body.innerHTML));
   await tab.evaluate(()=>window.zone('Asia/Tokyo'));await tab.waitForFunction(()=>/222/.test(document.body.innerHTML));await tab.waitForTimeout(300);release();await tab.waitForTimeout(500);
   const days=await tab.evaluate(()=>document.getElementById('app').innerHTML);
   // Both months are on screen: today's, and December's 25th, whose old answer arrived last.
   assert.doesNotMatch(days,/111/);assert.equal(await tab.evaluate(()=>[...document.querySelectorAll('a')].filter(day=>/222/.test(day.outerHTML)).length),2);assert.ok(months.includes('Asia/Tokyo 2026-01')&&months.includes('Asia/Tokyo 2025-12'),months.join());}),
 ]);
}finally{await browser.close();server.close();}
for(const [name,result] of results)console.log(engine,result==='pass'?'ok':'not ok',name,result==='pass'?'':result);
if(process.env.MFA_BROWSER_OUT)await fs.writeFile(path.join(process.env.MFA_BROWSER_OUT,`dictation-days-${engine}.json`),JSON.stringify(results,null,1));
process.exitCode=results.every(row=>row[1]==='pass')?0:1;
