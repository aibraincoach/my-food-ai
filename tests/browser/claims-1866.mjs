// #1866 claims 2, 4a, 5a, 6 and 7 with the real components in a real browser. No app server is needed.
// MFA_PLAYWRIGHT_MODULE=… ONLY_ENGINE=chromium|firefox node tests/browser/claims-1866.mjs
// CLAIMS_SOURCE=/path/to/another/checkout draws that checkout's components instead (to show a claim failing there).
import assert from 'node:assert/strict';import fs from 'node:fs/promises';import http from 'node:http';import path from 'node:path';
import {build} from 'esbuild';
const here=path.resolve(import.meta.dirname,'../..'),source=path.resolve(process.env.CLAIMS_SOURCE??here),engine=process.env.ONLY_ENGINE??'chromium';
const playwright=await import(process.env.MFA_PLAYWRIGHT_MODULE??'playwright');
const page=`
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {NextIntlClientProvider} from 'next-intl';
import en from '@/../messages/en.json';import Header from '@/components/PostDetailHeader';import Product from '@/components/CorrectProductAction';import {Sheet} from '@/components/ui/Sheet';
import PostOpenFrame from '@/components/PostOpenFrame';import {rememberPost} from '@/lib/posts/open-frame';import ShellHome from '@/components/ShellHome';
function Picker(){const [open,setOpen]=useState(true);return <><p id="picker">{open?'open':'closed'}</p><Sheet open={open} onClose={()=>setOpen(false)} label="Edit"><input id="typed"/><select id="choice"><option>g</option><option>ml</option></select><input id="when" type="datetime-local"/></Sheet></>;}
// Another person's meal whose author has no handle yet; the viewer's own is "viewer".
rememberPost({id:'22222222-2222-4222-8222-222222222222',user_id:'other-person',handle:'',caption:'Their rice',eaten_at:'2026-01-01T00:00:00Z',status:'ready',slides:[],items:[],visibility:'everyone',created_at:'2026-01-01T00:00:00Z'});
function Shell(){const [draft,setDraft]=useState(true);return <>{draft&&<div role="dialog"><textarea id="draft" defaultValue="half a meal"/><button onClick={()=>{window.dispatchEvent(new Event('entry-closed'));setDraft(false);}}>Close draft</button></div>}<ShellHome/></>;}
const view={author:<PostOpenFrame id="22222222-2222-4222-8222-222222222222"/>,shell:<Shell/>,servings:<Header owner postId="11111111-1111-4111-8111-111111111111" caption="Rice" eatenAt="2026-01-01T00:00:00Z" handle="me" servings={1} showServings/>,product:<Product/>,picker:<Picker/>}[location.hash.slice(1)];
createRoot(document.getElementById('app')).render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">{view}</NextIntlClientProvider>);`;
const stub=`const router={push(){},refresh(){},replace(){},prefetch(){}};export const useRouter=()=>router;export const usePathname=()=>'/';export const useSearchParams=()=>new URLSearchParams();export const useParams=()=>({});export const redirect=()=>{};export const notFound=()=>{};`;
const out=await build({stdin:{contents:page,loader:'tsx',resolveDir:here},bundle:true,write:false,format:'esm',platform:'browser',jsx:'automatic',nodePaths:[here+'/node_modules'],logLevel:'error',
 define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_SUPABASE_URL':'"http://127.0.0.1:9"','process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY':'"test"','process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY':'"test"','process.env':'{}'},
 plugins:[{name:'source',setup(b){b.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'stub'}));b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:stub}));
  // ShellHome alone: its panels are drawn empty. The signed-in person is "viewer".
  b.onResolve({filter:/^@\/components\/(Feed|DayRings|DesktopToday|NeedsInputStrip|SavedMealsButton|PostActions|LiveNutritionCard)$/},()=>({path:'empty',namespace:'empty'}));b.onResolve({filter:/^\.\/LiveNutritionCard$/},()=>({path:'empty',namespace:'empty'}));b.onLoad({filter:/.*/,namespace:'empty'},()=>({contents:'export default ()=>null'}));
  b.onResolve({filter:/^@\/lib\/supabase\/client$/},()=>({path:'client',namespace:'client'}));b.onLoad({filter:/.*/,namespace:'client'},()=>({contents:`const session={user:{id:'viewer-id'}},row={select:()=>row,eq:()=>row,maybeSingle:async()=>({data:{handle:'viewer',avatar_media_id:null}})};
   export const createClient=()=>({auth:{getSession:async()=>({data:{session}}),getUser:async()=>({data:{user:session.user}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},from:()=>row});`}));
  b.onResolve({filter:/^@\//},args=>b.resolve('./'+args.path.slice(2),{resolveDir:source+'/src',kind:args.kind}));
  // One copy of React and the other packages, whichever checkout is drawn.
  if(source!==here)b.onResolve({filter:/^(?:[^./@]|@[^/])/},args=>args.resolveDir.startsWith(source)?b.resolve(args.path,{resolveDir:here,kind:args.kind}):undefined);}}]});
const server=http.createServer((request,response)=>{response.setHeader('content-type',request.url==='/app.js'?'text/javascript':'text/html');response.end(request.url==='/app.js'?out.outputFiles[0].text:'<!doctype html><meta name="viewport" content="width=device-width"><div id="app"></div><script type="module" src="/app.js"></script>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port,results=[];
const browser=await playwright[engine].launch(engine==='chromium'?{args:['--no-sandbox']}:{});
async function claim(name,view,run){
 const tab=await browser.newPage(),saved=[];tab.setDefaultTimeout(8000);
 await tab.route('**/api/**',async route=>{const request=route.request(),at=new URL(request.url());
  if(at.pathname.endsWith('/servings')){if(name.includes('refused')){await new Promise(resolve=>setTimeout(resolve,300));return route.fulfill({status:500,json:{}});}saved.push(request.postDataJSON().servings);return route.fulfill({json:{ok:true}});}
  if(at.pathname==='/api/fdc/barcode'){const gtin=at.searchParams.get('code');return route.fulfill({json:{product:{gtin,name:'Product '+gtin.slice(-2),basisUnit:'g',per100g:{calories:100},source:'usda'}}});}
  if(at.pathname.endsWith('/correction')){saved.push([at.pathname.split('/')[3],request.postDataJSON().name]);return route.fulfill({json:{ok:true}});}
  return route.fulfill({json:{}});});
 try{await tab.goto(url+'/#'+view);await run(tab,saved);results.push([name,'pass']);}catch(error){results.push([name,'FAIL '+String(error.message).split('\n').slice(0,6).join(' ')]);}finally{await tab.close();}
}
const opened=async(tab,field)=>assert.equal(await tab.locator(field).evaluate(node=>node.matches(':open')),true,'the picker is open before Escape');
const open=async tab=>{await tab.getByRole('button',{name:/^Edit servings/}).click();return tab.locator('input[inputmode=decimal]');};
try{
 await Promise.all([
  claim('2: a second barcode for the same meal gets its own form','product',async(tab,saved)=>{
   const ask=gtin=>tab.evaluate(value=>window.dispatchEvent(new CustomEvent('correct-product',{detail:{gtin:value,postId:'11111111-1111-4111-8111-111111111111'}})),gtin);
   const name=tab.locator('input[data-correct-product-name],[data-correct-product-name] input').first();
   await tab.waitForTimeout(300);await ask('4006381333931');await name.waitFor();assert.equal(await name.inputValue(),'Product 31');
   await ask('0036000291452');await tab.waitForTimeout(500);assert.equal(await name.inputValue(),'Product 52');
   await tab.getByRole('button',{name:/Save/}).click();await tab.waitForTimeout(300);assert.match(saved[0][0],/036000291452$/);assert.equal(saved[0][1],'Product 52');}),
  claim('4a: + after typing changes the typed number and saves once','servings',async(tab,saved)=>{const box=await open(tab);await box.fill('3');await tab.getByRole('button',{name:'+',exact:true}).or(tab.locator('button',{hasText:/^\+$/})).first().click();await tab.waitForTimeout(400);assert.deepEqual(saved,[3.5]);}),
  claim('4a: − after typing changes the typed number and saves once','servings',async(tab,saved)=>{const box=await open(tab);await box.fill('3');await tab.locator('button',{hasText:/^−$/}).click();await tab.waitForTimeout(400);assert.deepEqual(saved,[2.5]);}),
  claim('4a: Escape saves nothing','servings',async(tab,saved)=>{const box=await open(tab);await box.fill('3');await box.press('Escape');await tab.waitForTimeout(400);assert.deepEqual(saved,[]);assert.match(await tab.locator('#app').innerText(),/1 serving/);}),
  claim('4a: Done, Enter and leaving the box each save the typed number once','servings',async(tab,saved)=>{
   let box=await open(tab);await box.fill('3');await tab.getByRole('button',{name:/Done|Close/}).first().click();await tab.waitForTimeout(300);assert.deepEqual(saved,[3]);
   box=await open(tab);await box.fill('4');await box.press('Enter');await tab.waitForTimeout(300);assert.deepEqual(saved,[3,4]);
   await box.fill('5');await tab.mouse.click(600,500);await tab.waitForTimeout(300);assert.deepEqual(saved,[3,4,5]);}),
  claim('4a: Done keeps the box and its message when the save is refused','servings',async tab=>{const box=await open(tab);await box.fill('3');await tab.getByRole('button',{name:/Done|Close/}).first().click();
   await tab.getByRole('alert').waitFor();assert.equal(await box.inputValue(),'1');await tab.getByRole('button',{name:/Done|Close/}).first().click();await tab.getByRole('button',{name:/^Edit servings/}).waitFor();}),
  claim('4a: a quick amount after typing saves only that amount','servings',async(tab,saved)=>{const box=await open(tab);await box.fill('3');await tab.getByRole('button',{name:'½',exact:true}).click();await tab.waitForTimeout(400);assert.deepEqual(saved,[0.5]);}),
  claim('5a: another person\'s meal never carries the reader\'s own name','author',async tab=>{await tab.setViewportSize({width:390,height:800});await tab.getByText('Their rice').waitFor();await tab.waitForTimeout(400);assert.doesNotMatch(await tab.locator('#app').innerText(),/viewer/);}),
  claim('6: widening the window keeps a half-written meal, then the page changes once it is closed','shell',async tab=>{
   await tab.setViewportSize({width:800,height:800});await tab.reload();await tab.locator('#draft').fill('two eggs and');await tab.setViewportSize({width:1300,height:800});await tab.waitForTimeout(600);
   assert.equal(await tab.locator('#draft').inputValue(),'two eggs and');assert.doesNotMatch(tab.url(),/[?&]_=/);
   await tab.getByRole('button',{name:'Close draft'}).click();await tab.waitForURL(/[?&]_=\d+/);}),
 ]);
 // One at a time: only the tab in front can hold a list or date picker open.
  await claim('7: Escape in an open date picker keeps the sheet and the typed text','picker',async tab=>{await tab.locator('#typed').fill('half typed');await tab.locator('#when').evaluate(field=>field.addEventListener('click',()=>field.showPicker(),{once:true}));await tab.locator('#when').click();await tab.waitForTimeout(400);await opened(tab,'#when');await tab.keyboard.press('Escape');await tab.waitForTimeout(300);assert.equal(await tab.locator('#picker').innerText(),'open');assert.equal(await tab.locator('#typed').inputValue(),'half typed');});
  await claim('7: Escape with nothing open still closes the sheet','picker',async tab=>{await tab.locator('#choice').focus();await tab.keyboard.press('Escape');await tab.waitForTimeout(300);assert.equal(await tab.locator('#picker').innerText(),'closed');});
  await claim('7: Escape in an open list keeps the sheet and the typed text','picker',async tab=>{await tab.locator('#typed').fill('half typed');await tab.locator('#choice').focus();await tab.keyboard.press('Alt+ArrowDown');await tab.waitForTimeout(300);await opened(tab,'#choice');await tab.keyboard.press('Escape');await tab.waitForTimeout(300);assert.equal(await tab.locator('#picker').innerText(),'open');assert.equal(await tab.locator('#typed').inputValue(),'half typed');});
}finally{await browser.close();server.close();}
for(const [name,result] of results)console.log(engine,result==='pass'?'ok':'not ok',name,result==='pass'?'':result);
if(process.env.MFA_BROWSER_OUT)await fs.writeFile(path.join(process.env.MFA_BROWSER_OUT,`claims-1866-${engine}.json`),JSON.stringify(results,null,1));
process.exitCode=results.every(row=>row[1]==='pass')?0:1;
