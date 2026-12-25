// A meal's caption carries its author's name, never the reader's: the opening frame and the meal page, drawn in a real browser.
// MFA_PLAYWRIGHT_MODULE=… ONLY_ENGINE=chromium|firefox node tests/browser/caption-author.mjs   (CLAIMS_SOURCE=/other/checkout draws that one)
import assert from 'node:assert/strict';import fs from 'node:fs/promises';import http from 'node:http';import path from 'node:path';
import {build} from 'esbuild';
const here=path.resolve(import.meta.dirname,'../..'),source=path.resolve(process.env.CLAIMS_SOURCE??here),engine=process.env.ONLY_ENGINE??'chromium';
const playwright=await import(process.env.MFA_PLAYWRIGHT_MODULE??'playwright');
const page=`
import React from 'react';import {createRoot} from 'react-dom/client';import {NextIntlClientProvider} from 'next-intl';
import en from '@/../messages/en.json';import Overlay from '@/components/OutlineOverlay';import PostOpenFrame from '@/components/PostOpenFrame';import {rememberPost} from '@/lib/posts/open-frame';
const id='22222222-2222-4222-8222-222222222222',meal={id,caption:'Their rice',eaten_at:'2026-01-01T00:00:00Z',status:'ready',slides:[],items:[],visibility:'everyone',created_at:'2026-01-01T00:00:00Z'};
const people={other:{user_id:'other-person',handle:'mika'},nameless:{user_id:'other-person',handle:''},mine:{user_id:'viewer-id',handle:'viewer'},unnamed:{user_id:'viewer-id',handle:''}};
const [view,who]=location.hash.slice(1).split('-'),person=people[who];rememberPost({...meal,...person});
const page=<Overlay owner={person.user_id==='viewer-id'} author={{userId:person.user_id,handle:person.handle}} initialized readOnly postId={id} caption={meal.caption} eatenAt={meal.eaten_at} status="ready" photo={null} items={[]}/>;
createRoot(document.getElementById('app')).render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">{view==='page'?page:<PostOpenFrame id={id}/>}</NextIntlClientProvider>);`;
const stub=`const router={push(){},refresh(){},replace(){},prefetch(){}};export const useRouter=()=>router;export const usePathname=()=>'/';export const useSearchParams=()=>new URLSearchParams();export const useParams=()=>({});export const redirect=()=>{};export const notFound=()=>{};`;
const out=await build({stdin:{contents:page,loader:'tsx',resolveDir:here},bundle:true,write:false,format:'esm',platform:'browser',jsx:'automatic',nodePaths:[here+'/node_modules'],logLevel:'error',
 define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_SUPABASE_URL':'"http://127.0.0.1:9"','process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY':'"test"','process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY':'"test"','process.env':'{}'},
 plugins:[{name:'source',setup(b){b.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'stub'}));b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:stub}));
  // Buttons and cards around the caption are drawn empty. The signed-in person is "viewer".
  b.onResolve({filter:/^@\/components\/(PostActions|LiveNutritionCard|NutritionSummary|ShareCard)$/},()=>({path:'empty',namespace:'empty'}));b.onResolve({filter:/^\.\/LiveNutritionCard$/},()=>({path:'empty',namespace:'empty'}));b.onLoad({filter:/.*/,namespace:'empty'},()=>({contents:'export default ()=>null'}));
  b.onResolve({filter:/^@\/lib\/supabase\/client$/},()=>({path:'client',namespace:'client'}));b.onLoad({filter:/.*/,namespace:'client'},()=>({contents:`const session={user:{id:'viewer-id'}},row={select:()=>row,eq:()=>row,maybeSingle:async()=>({data:{handle:'viewer',avatar_media_id:null}})};
   export const createClient=()=>({auth:{getSession:async()=>({data:{session}}),getUser:async()=>({data:{user:session.user}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},from:()=>row});`}));
  b.onResolve({filter:/^@\//},args=>b.resolve('./'+args.path.slice(2),{resolveDir:source+'/src',kind:args.kind}));
  // One copy of React and the other packages, whichever checkout is drawn.
  if(source!==here)b.onResolve({filter:/^(?:[^./@]|@[^/])/},args=>args.resolveDir.startsWith(source)?b.resolve(args.path,{resolveDir:here,kind:args.kind}):undefined);}}]});
const server=http.createServer((request,response)=>{response.setHeader('content-type',request.url==='/app.js'?'text/javascript':'text/html');response.end(request.url==='/app.js'?out.outputFiles[0].text:'<!doctype html><meta name="viewport" content="width=device-width"><div id="app"></div><script type="module" src="/app.js"></script>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port,results=[];
const browser=await playwright[engine].launch(engine==='chromium'?{args:['--no-sandbox']}:{});
try{
 await Promise.all(['frame','page'].flatMap(view=>[['other',/mika Their rice/],['nameless',/Their rice/],['mine',/viewer Their rice/],['unnamed',/viewer Their rice/]].map(async([who,want])=>{
  const tab=await browser.newPage({viewport:{width:390,height:800}}),name=view+' '+who;tab.setDefaultTimeout(8000);await tab.route('**/api/**',route=>route.fulfill({json:{}}));
  try{await tab.goto(url+'/#'+view+'-'+who);const line=tab.locator('[data-i18n-stored=caption]').first();await line.waitFor();await tab.waitForTimeout(500);const text=await line.innerText();
   assert.match(text,want);if(who==='other'||who==='nameless')assert.doesNotMatch(text,/viewer/);
   // A changed handle shows at once on your own meals and never on another person's.
   await tab.evaluate(()=>window.dispatchEvent(new CustomEvent('profile-identity-changed',{detail:{handle:'renamed'}})));await tab.waitForTimeout(200);
   const after=await line.innerText();if(who==='mine'||who==='unnamed')assert.match(after,/renamed Their rice/);else assert.equal(after,text);results.push([name,'pass']);}
  catch(error){results.push([name,'FAIL '+String(error.message).split('\n').slice(0,4).join(' ')]);}finally{await tab.close();}
 })));
}finally{await browser.close();server.close();}
for(const [name,result] of results)console.log(engine,result==='pass'?'ok':'not ok',name,result==='pass'?'':result);
if(process.env.MFA_BROWSER_OUT)await fs.writeFile(path.join(process.env.MFA_BROWSER_OUT,`caption-author-${engine}.json`),JSON.stringify(results,null,1));
process.exitCode=results.every(row=>row[1]==='pass')?0:1;
