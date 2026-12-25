// #1857 a photo being added to a meal, and #1907 the comment button on the meal page, with the real components in a real browser.
// MFA_PLAYWRIGHT_MODULE=… ONLY_ENGINE=chromium|firefox node tests/browser/added-photo-comment.mjs   (CLAIMS_SOURCE=/other/checkout draws that one)
import assert from 'node:assert/strict';import fs from 'node:fs/promises';import http from 'node:http';import path from 'node:path';
import {build} from 'esbuild';
const here=path.resolve(import.meta.dirname,'../..'),source=path.resolve(process.env.CLAIMS_SOURCE??here),engine=process.env.ONLY_ENGINE??'chromium';
const playwright=await import(process.env.MFA_PLAYWRIGHT_MODULE??'playwright');
const page=`
import React,{useState,useEffect} from 'react';import {createRoot} from 'react-dom/client';import {NextIntlClientProvider} from 'next-intl';
import en from '@/../messages/en.json';import ja from '@/../messages/ja.json';import PostCard from '@/components/PostCard';import PostActions from '@/components/PostActions';import CommentComposer from '@/components/CommentComposer';
const lang=new URLSearchParams(location.hash.slice(1)).get('lang')==='ja'?'ja':'en',view=new URLSearchParams(location.hash.slice(1)).get('view');
const id='22222222-2222-4222-8222-222222222222',dot=color=>'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="'+color+'"/></svg>');
const photo=(name,color)=>({id:name,url:dot(color),kind:'photo',width:400,height:400});
const meal={id,user_id:'viewer-id',handle:'viewer',follow_state:'self',caption:'My own words',eaten_at:'2026-01-01T00:00:00Z',created_at:'2026-01-01T00:00:00Z',status:'ready',visibility:'only_me',items:[],slides:[photo('own','green')]};
const upload={operationId:'op',caption:'Leftovers',eatenAt:null,state:'uploading',sent:1,total:4,previewUrl:dot('red'),attachment:{postId:id,notEaten:true}};
function Card({grouped,failed,at=0}){const [step,setStep]=useState(at);window.drop=()=>setGone(true);const [gone,setGone]=useState(false);window.next=()=>setStep(value=>value+1);
 const slides=grouped?[photo('own','green'),photo('second','blue')]:meal.slides;
 const post={...meal,...(grouped?{group:{id:'g',eatenAtMin:meal.eaten_at,eatenAtMax:meal.eaten_at}}:{}),slides:step>=2&&!gone?[...slides,{...photo('added','red'),not_eaten:true}]:slides};
 const now=step>=1?{...upload,state:'uploaded',postId:id,addedMediaId:'added'}:{...upload,...(failed?{state:'failed'}:{})};
 return <PostCard post={post} upload={step>=3?undefined:now}/>;}
const Page=({owner=true,drink=false})=><div style={{paddingTop:300}}><PostActions detail owner={owner} drink={drink} status="ready" postId={id} modelCommentId={null} fingerprint={null}/><div style={{height:900}}/>{owner&&!drink&&<CommentComposer postId={id} onPosted={()=>{window.posted=(window.posted??0)+1;}}/>}<div style={{height:900}}/></div>;
const views={single:<Card/>,grouped:<Card grouped/>,failed:<Card failed/>,late:<Card at={2}/>,page:<Page/>,other:<Page owner={false}/>,drink:<Page drink/>};
createRoot(document.getElementById('app')).render(<NextIntlClientProvider locale={lang} messages={lang==='ja'?ja:en} timeZone="UTC">{views[view]}</NextIntlClientProvider>);`;
const stub=`const router={push(){},refresh(){},replace(){},prefetch(){}};export const useRouter=()=>router;export const usePathname=()=>'/';const params=new URLSearchParams(location.search);export const useSearchParams=()=>params;export const useParams=()=>({});export const redirect=()=>{};export const notFound=()=>{};`;
const out=await build({stdin:{contents:page,loader:'tsx',resolveDir:here},bundle:true,write:false,format:'esm',platform:'browser',jsx:'automatic',nodePaths:[here+'/node_modules'],logLevel:'error',
 define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_SUPABASE_URL':'"http://127.0.0.1:9"','process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY':'"test"','process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY':'"test"','process.env':'{}'},
 plugins:[{name:'source',setup(b){b.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'stub'}));b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:stub}));
  // A link to the address already open does nothing, as in the app.
  b.onResolve({filter:/^@\/components\/DeferredPrefetchLink$|^next\/link$/},()=>({path:'link',namespace:'link'}));b.onLoad({filter:/.*/,namespace:'link'},()=>({resolveDir:here,loader:'jsx',contents:`export default function Link({prefetch,href,children,...rest}){return <a href={href} {...rest} onClick={event=>event.preventDefault()}>{children}</a>}`}));
  b.onResolve({filter:/^@\/components\/(ThumbsFeedback|LiveNutritionCard|VoiceRecorder|CaptionCard)$/},()=>({path:'empty',namespace:'empty'}));b.onResolve({filter:/^\.\/LiveNutritionCard$/},()=>({path:'empty',namespace:'empty'}));b.onLoad({filter:/.*/,namespace:'empty'},()=>({contents:'export default ()=>null'}));
  b.onResolve({filter:/^@\/lib\/supabase\/client$/},()=>({path:'client',namespace:'client'}));b.onLoad({filter:/.*/,namespace:'client'},()=>({contents:`const session={user:{id:'viewer-id'}},row={select:()=>row,eq:()=>row,maybeSingle:async()=>({data:{handle:'viewer',avatar_media_id:null}})};
   export const createClient=()=>({auth:{getSession:async()=>({data:{session}}),getUser:async()=>({data:{user:session.user}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},from:()=>row});`}));
  b.onResolve({filter:/^@\//},args=>b.resolve('./'+args.path.slice(2),{resolveDir:source+'/src',kind:args.kind}));
  // One copy of React and the other packages, whichever checkout is drawn.
  if(source!==here)b.onResolve({filter:/^(?:[^./@]|@[^/])/},args=>args.resolveDir.startsWith(source)?b.resolve(args.path,{resolveDir:here,kind:args.kind}):undefined);}}]});
const server=http.createServer((request,response)=>{response.setHeader('content-type',request.url==='/app.js'?'text/javascript':'text/html');response.end(request.url==='/app.js'?out.outputFiles[0].text:'<!doctype html><meta name="viewport" content="width=device-width"><div id="app"></div><script type="module" src="/app.js"></script>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port,results=[];
const browser=await playwright[engine].launch(engine==='chromium'?{args:['--no-sandbox']}:{});
async function claim(name,address,run){
 const tab=await browser.newPage({viewport:{width:390,height:844}}),errors=[];tab.setDefaultTimeout(8000);tab.on('pageerror',error=>errors.push(error.message));
 await tab.route('**/api/**',route=>route.fulfill({json:{comment:{id:'c',author:'user',body:'x',created_at:'2026-01-01T00:00:00Z'}}}));
 try{await tab.goto(url+address);await run(tab);assert.deepEqual(errors,[]);results.push([name,'pass']);}
 catch(error){results.push([name,'FAIL '+[...errors,...String(error.message).split('\n').slice(0,4)].join(' ')]);}finally{await tab.close();}
}
// The page has no styles here, so slides stack: a photo further down loads once it is scrolled to.
const reach=async tab=>{await tab.locator('article img').last().scrollIntoViewIfNeeded();await tab.waitForTimeout(400);};
const colors=tab=>tab.locator('article img').evaluateAll(list=>list.map(image=>/fill%3D%22(\w+)%22/.exec(image.src)?.[1]));
const box=tab=>tab.evaluate(()=>{const field=document.getElementById('comment-field'),r=field?.getBoundingClientRect();return{focused:document.activeElement===field,seen:!!r&&r.top>=0&&r.bottom<=innerHeight};});
const ok={focused:true,seen:true},comment=tab=>tab.locator('[data-post-action-left][aria-label="Comment or correct"]');
const shot=async(tab,name)=>{if(process.env.MFA_BROWSER_OUT)await tab.screenshot({path:process.env.MFA_BROWSER_OUT+'/'+name+'-'+engine+'.png'});};
try{
 await Promise.all([
  claim('1857: the meal keeps its own photo first, the added one comes last and stays until the meal has it','/#view=single',async tab=>{
   await tab.locator('article img').first().waitFor();assert.deepEqual(await colors(tab),['green','red']);await tab.getByText('My own words').waitFor();await shot(tab,'adding');
   await tab.evaluate(()=>window.next());assert.deepEqual(await colors(tab),['green','red'],'sent, the meal not read again yet');
   await tab.evaluate(()=>window.next());await reach(tab);assert.deepEqual(await colors(tab),['green','red'],'the meal\'s own list now has it, once');
   await tab.evaluate(()=>window.next());assert.deepEqual(await colors(tab),['green','red']);}),
  claim('1857: a grouped meal keeps both photos and gets the added one last','/#view=grouped',async tab=>{
   await tab.locator('article img').first().waitFor();await reach(tab);await tab.locator('article [aria-label="Meal photos"]').first().waitFor();const seen=await colors(tab);assert.equal(seen[0],'green');assert.equal(seen.at(-1),'red');assert.equal(seen.filter(color=>color==='red').length,1);assert.ok(seen.includes('blue'));await shot(tab,'adding-grouped');}),
  claim('1857: a card opened after the photo landed shows it once, and removing it does not bring it back','/#view=late',async tab=>{
   await tab.locator('article img').first().waitFor();await reach(tab);assert.deepEqual(await colors(tab),['green','red']);assert.equal(await tab.locator('[data-added-photo]').count(),0);
   await tab.evaluate(()=>window.drop());assert.deepEqual(await colors(tab),['green']);}),
  ...['single','failed'].map(view=>claim('1857: the meal keeps its own menu, buttons and time while a photo is added: '+view,'/#view='+view,async tab=>{
   await tab.locator('article img').first().waitFor();assert.equal(await tab.locator('article [inert] [data-post-action-left]').count(),0);assert.ok(await tab.locator('article [data-post-action-left]').count()>0);
   assert.equal(await tab.locator('article').getByText('Just now').count(),0);assert.equal(await tab.getByText('Edit caption').count(),1,'the meal\'s own menu, not the upload\'s');await tab.getByText('1/2').waitFor();})),
  claim('1857: a failed added photo keeps Try again and Remove, after the meal\'s own photo','/#view=failed',async tab=>{
   await tab.locator('article img').first().waitFor();assert.deepEqual(await colors(tab),['green','red']);const slide=tab.locator('[data-added-photo]');await slide.scrollIntoViewIfNeeded();
   await slide.getByRole('button',{name:'Try again'}).waitFor();await slide.getByRole('button',{name:'Remove'}).waitFor();await shot(tab,'adding-failed');}),
  claim('1907: every tap on the meal page\'s comment button puts the cursor in the box','/posts/x?reply=1#view=page',async tab=>{
   await tab.locator('#comment-field').waitFor();await tab.waitForTimeout(200);assert.deepEqual(await box(tab),ok,'arriving from the feed');
   for(const tap of ['second','third']){await tab.evaluate(()=>{document.activeElement.blur();scrollTo(0,0);});await comment(tab).click();assert.deepEqual(await box(tab),ok,tap+' tap');}
   await shot(tab,'comment');await tab.keyboard.type('Halve it.');await tab.keyboard.press('Enter');await tab.waitForFunction(()=>window.posted===1);}),
  claim('1907: the first tap works on a page opened without the reply address','/posts/x#view=page',async tab=>{
   await comment(tab).waitFor();assert.equal((await box(tab)).focused,false);await comment(tab).click();assert.deepEqual(await box(tab),ok);}),
  ...['other','drink'].map(view=>claim('1907: no comment button where the page has no box: '+view,'/posts/x#view='+view,async tab=>{
   await tab.locator('[data-post-action-left]').first().waitFor({state:'attached'});assert.equal(await comment(tab).count(),0);})),
  claim('1907: Japanese','/posts/x#view=page&lang=ja',async tab=>{const button=tab.locator('button[data-post-action-left]').first();await button.click();assert.deepEqual(await box(tab),ok);await shot(tab,'comment-ja');}),
 ]);
}finally{await browser.close();server.close();}
for(const [name,result] of results)console.log(engine,result==='pass'?'ok':'not ok',name,result==='pass'?'':result);
if(process.env.MFA_BROWSER_OUT)await fs.writeFile(path.join(process.env.MFA_BROWSER_OUT,`added-photo-comment-${engine}.json`),JSON.stringify(results,null,1));
process.exitCode=results.every(row=>row[1]==='pass')?0:1;
