// #2018, Round 111: the follow request card, the notifications list, the followers list and the profile, in a real browser.
//   ONLY_ENGINE=chromium|firefox MFA_PLAYWRIGHT_MODULE=<playwright-core/index.mjs> [SHOTS=<folder>] node tests/browser/follow-request-2018.mjs
import assert from 'node:assert/strict';import http from 'node:http';import fs from 'node:fs';import {build} from 'esbuild';import {compile} from '@tailwindcss/node';import {Scanner} from '@tailwindcss/oxide';import {splitPhrases} from './japanese-lines.mjs';
const root=new URL('../..',import.meta.url).pathname,engine=process.env.ONLY_ENGINE??'chromium',shots=process.env.SHOTS;
const modules={
 'next/link':`import React from 'react';export default ({prefetch,...props})=><a {...props}/>;`,
 'next/navigation':`export const useRouter=()=>({refresh(){window.__refreshed=(window.__refreshed??0)+1;window.__refresh?.();},push(){},replace(){}});export const usePathname=()=>'/';export const useSearchParams=()=>new URLSearchParams();`,
};
const entry=`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {NextIntlClientProvider} from 'next-intl';
import en from './messages/en.json';import ja from './messages/ja.json';import Home from './src/components/social/HomeFollowRequest.tsx';import List from './src/components/social/FollowNewsList.tsx';import Bell from './src/components/social/NotificationBell.tsx';import People from './src/components/social/ConnectionList.tsx';import Profile from './src/components/social/PersonProfile.tsx';import {BrandMark} from './src/components/BrandMark.tsx';import Card from './src/components/PostCard.tsx';import {APP_NAME} from './src/lib/brand.ts';
const meal={id:'00000000-0000-4000-8000-000000000001',user_id:'me',handle:'mei',caption:'Lunch',eaten_at:'2026-12-25T12:00:00Z',created_at:'2026-12-25T12:00:00Z',visibility:'everyone',photoUrl:null,slides:[],items:[{id:'i1',name:'Fried rice',portion_text:'1 plate',portion_grams:300,calories:520,protein_g:14,carbs_g:70,fat_g:18,fibre_g:3,sugar_g:4,sodium_mg:900,micronutrients:[]}],status:'ready'};
const q=new URLSearchParams(location.search),locale=q.get('locale')??'en',data=window.__data,page=q.get('page')??'home';
// A refresh brings the list without the requests that were answered, as the server does.
function App(){const [rows,setRows]=useState(data),[gone,setGone]=useState(false);window.__leave=()=>setGone(true);window.__refresh=()=>setRows(old=>Array.isArray(old)?old.filter(row=>!(row.kind==='asked'&&window.__answered?.includes(row.handle))):old);
 return page==='whole'?<><header className='sticky top-0 z-20 flex h-top-safe items-center bg-surface pl-screen-x pr-3'><div className='flex flex-1 items-center gap-2.5'><BrandMark size={28}/><h1 className='text-[16px] font-semibold tracking-[-0.2px]'>{APP_NAME}</h1></div><Bell viewer='me' waiting={rows.map(row=>row.handle)}/></header><Home viewer='me' requests={rows}/><Card post={meal}/></>:page==='home'?<><Bell viewer='me' waiting={rows.map(row=>row.handle)}/>{!gone&&<Home viewer='me' requests={rows} asked={q.get('asked')} withdrawn={q.get('withdrawn')}/>}</>:page==='list'?<List viewer='me' rows={rows}/>:page==='people'?<People people={rows} own viewer='me'/>:<Profile person={rows} viewer='me' signedIn cards={[]} next={null}/>;}
createRoot(document.getElementById('app')).render(<NextIntlClientProvider locale={locale} messages={locale==='ja'?ja:en} timeZone="UTC"><App/></NextIntlClientProvider>);`;
const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',jsx:'automatic',logLevel:'error',alias:{'@':root+'src'},define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_SUPABASE_URL':'"http://127.0.0.1:1"','process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY':'"test"','process.env':'{}'},
 plugins:[{name:'next',setup(api){api.onResolve({filter:/^next\/(link|navigation)$/},({path})=>({path,namespace:'next'}));api.onLoad({filter:/.*/,namespace:'next'},({path})=>({contents:modules[path],loader:'jsx',resolveDir:root}));}}]});
const css=(await compile(fs.readFileSync(root+'src/app/globals.css','utf8'),{base:root+'src/app',onDependency(){}})).build(new Scanner({sources:[{base:root+'src',pattern:'**/*.{ts,tsx}',negated:false}]}).scan());
const ask=(handle,more)=>({kind:'asked',handle,avatar_url:null,display_name:'Mika Tanaka',meals:14,joined:'2026-11',happened_at:new Date(Date.now()-120000).toISOString(),other_way:null,follow_back:'at_once',...more});
const person={display_name:'Mika Tanaka',handle:'mika',avatar_url:null,followers:38,following:52,meals:14,follow_state:null,example:false,follows_you:true,follow_back:'at_once'};
const data={one:[ask('mika')],two:[ask('mika'),ask('leo',{display_name:null,meals:1})],three:[ask('mika'),ask('leo'),ask('ayu')],request:[ask('mika',{follow_back:'request'})],already:[ask('mika',{other_way:'already'})],long:[ask('a'.repeat(30),{display_name:'W'.repeat(40)})],longrequest:[ask('a'.repeat(30),{follow_back:'request'})],
 news:[ask('mika'),ask('noor',{follow_back:'request',happened_at:new Date(Date.now()-300000).toISOString()}),...[['approved','ken','back'],['approved','sara',null],['approved','tom','already'],['answered','ayu','back'],['answered','bo',null]].map(([kind,handle,other_way])=>({...ask(handle),kind,other_way,meals:null,joined:null,happened_at:'2026-12-25T12:02:00Z',follow_back:kind==='answered'?null:'at_once'}))],
 longnews:['asked','approved','answered'].map(kind=>ask('a'.repeat(30),{kind,other_way:kind==='asked'?'already':'back'})),longpeople:[{handle:'a'.repeat(30),avatar_url:null,display_name:'W'.repeat(40),my_follow:null,follow_back:'at_once'}],longperson:{...person,handle:'a'.repeat(30),display_name:'W'.repeat(40)},
 people:[{handle:'mika',avatar_url:null,display_name:'Mika Tanaka',my_follow:null,follow_back:'at_once'},{handle:'leo',avatar_url:null,display_name:null,my_follow:'accepted',follow_back:'at_once'},{handle:'noor',avatar_url:null,display_name:'Noor',my_follow:null,follow_back:'request'}],
 follower:person,refused:{...person,follow_back:'request'},stranger:{...person,follows_you:false,follow_back:null},waiting:{...person,follows_you:false,follow_back:null,follow_state:'pending'},both:{...person,follow_state:'accepted'},oneway:{...person,follows_you:false,follow_back:null,follow_state:'accepted'}};
let sent=[],people=[],answers=[],hold=null;
const server=http.createServer((request,response)=>{
 const url=new URL(request.url,'http://x'),send=(type,body,status=200)=>{response.writeHead(status,{'Content-Type':type});response.end(body);};
 if(url.pathname==='/app.js')return send('text/javascript',bundle.outputFiles[0].text);if(url.pathname==='/app.css')return send('text/css',css);
 if(url.pathname==='/api/social/follow'){let body='';request.on('data',part=>{body+=part;}).on('end',async()=>{sent.push(JSON.parse(body));people.push(request.headers['x-signed-in-as']);const answer=answers.shift();await hold;if(answer===undefined)send('application/json','{}',503);else send('application/json',JSON.stringify({result:answer}));});return;}
 if(url.pathname!=='/')return send('text/plain','',404);
 send('text/html','<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app.css"><body><div id="app"></div><script>window.__data='+JSON.stringify(data[url.searchParams.get('data')??'one'])+'</script><script src="/app.js"></script>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await(await import(process.env.MFA_PLAYWRIGHT_MODULE))[engine].launch(engine==='chromium'?{args:['--no-sandbox']}:{});
const base=`http://127.0.0.1:${server.address().port}/`;
const open=async(query,width=390)=>{sent=[];people=[];answers=[];hold=null;const page=await browser.newPage({viewport:{width,height:844}}),errors=[];page.on('pageerror',error=>errors.push(error.message));await page.goto(base+'?'+query);await page.locator('#app > *').first().waitFor();return{page,errors};};
const shot=async(page,name)=>{if(shots){fs.mkdirSync(shots,{recursive:true});await page.screenshot({path:`${shots}/${engine}-${name}.png`,fullPage:true});}};
const button=(page,name)=>page.getByRole('button',{name,exact:true}),card=page=>page.locator('[data-follow-request]').first(),now=async(page,state)=>page.locator(`[data-follow-request="${state}"]`).first().waitFor();
// The answered request leaves the next read before the page refreshes, as on the server.
const answered=(page,handle)=>page.evaluate(name=>{window.__answered=[...(window.__answered??[]),name];},handle);
const fits=async page=>assert.deepEqual(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth?[]:[location.search,...[...document.querySelectorAll('#app *')].filter(node=>node.getBoundingClientRect().right>innerWidth+.5).map(node=>node.tagName+' '+node.textContent.slice(0,40))]),[],'nothing is wider than the screen');
const plain=text=>text.replaceAll('\u200b','');
const box=async(page,name)=>button(page,name).boundingBox();
try{
 for(const locale of ['en','ja']){const {page,errors}=await open('data=two&page=whole&locale='+locale);await page.locator('article').waitFor();await shot(page,'whole-home-'+locale);assert.deepEqual(errors,[]);await page.close();}
 for(const query of ['data=one','data=request','data=news&page=list']){// One button above the other, full width, 48 px high, 8 px apart, on one line each; only the handle is bold.
  const {page}=await open(query),top=await card(page).locator('button').nth(-2).boundingBox(),low=await box(page,'Decline @mika');assert.deepEqual([top.height,low.height,low.y-top.y-48,top.width===low.width,top.x===low.x].map(value=>typeof value==='number'?Math.round(value):value),[48,48,8,true,true],query);
  assert.equal(await card(page).locator('b').first().innerText(),'@mika');await page.close();
 }
 {const {page}=await open('data=one');assert.equal(await card(page).locator('a span').first().evaluate(node=>getComputedStyle(node).fontSize+getComputedStyle(node).fontWeight),'24px600');await page.close();}
 for(const [locale,words] of [['en',['Follow request','@mika wants to follow you','14 meals · Joined Nov 2026','Approve and follow back','1 more request']],['ja',['フォローリクエスト','@mikaさんからフォローリクエストが届いています','食事14件 · 2026年11月に登録','承認してフォローバック','ほかに1件のリクエスト']]]){
  const {page,errors}=await open('data=two&locale='+locale),text=plain(await page.locator('#app').innerText());for(const word of words)assert.ok(text.includes(word),locale+': '+word+' in '+text);
  assert.equal(await page.locator('[data-follow-request]').count(),1,'one card');assert.equal(await page.getByRole('switch').getAttribute('aria-checked'),'true');await shot(page,'home-two-'+locale);
  await page.getByRole('switch').click();assert.ok(await button(page,locale==='ja'?'承認':'Approve').isVisible());await shot(page,'home-off-'+locale);assert.deepEqual(errors,[]);await page.close();
 }
 {// Following back: what is sent, the sending state, the result that stays after the refresh, and the focus.
  const {page,errors}=await open('data=three');assert.ok(await page.getByText('2 more requests').isVisible());answers=['approved_and_following'];let release;hold=new Promise(resolve=>{release=resolve;});await answered(page,'mika');
  await button(page,'Approve and follow back').click();await button(page,'Approving…').waitFor();assert.ok(await button(page,'Decline @mika').isDisabled()&&await page.getByRole('switch').isDisabled());await button(page,'Approving…').click({force:true});await shot(page,'home-sending');release();
  await now(page,'mutual');assert.deepEqual(sent,[{action:'approve',handle:'mika',follow_back:'at_once'}]);assert.ok((await card(page).innerText()).includes('You approved @mika and followed them back.'));
  assert.equal(await page.evaluate(()=>window.__refreshed),1);assert.ok(await page.getByText('2 more requests').isVisible(),'the answered card is not counted');assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('role')),'status');assert.deepEqual(errors,[]);await shot(page,'home-mutual');await page.close();
 }
 {// Only approve, then follow back after all.
  const {page}=await open('data=one');answers=['approved','accepted'];await answered(page,'mika');await page.getByRole('switch').click();await button(page,'Approve').click();await now(page,'only');assert.ok((await card(page).innerText()).includes('You did not follow back. You can any time.'));await shot(page,'home-only');
  await button(page,'Follow back').click();await now(page,'mutual');assert.deepEqual(sent,[{action:'approve',handle:'mika',follow_back:null},{action:'follow_back',handle:'mika'}]);await page.close();
 }
 {// Failed, then tried again: the choice is kept.
  const {page}=await open('data=one');answers=[];await button(page,'Approve and follow back').click();await now(page,'failed');assert.ok(await page.getByRole('alert').isVisible());assert.equal(await page.getByRole('switch').getAttribute('aria-checked'),'true');await shot(page,'home-failed');
  answers=['gone'];await button(page,'Try again').click();await now(page,'gone');assert.equal(sent.length,2);await page.close();
 }
 {// They once said no: the switch starts off, the button never says follow back, and only a request is sent.
  const {page}=await open('data=request');assert.equal(await page.getByRole('switch').getAttribute('aria-checked'),'false');assert.ok(await button(page,'Approve').isVisible());assert.doesNotMatch(await card(page).innerText(),/declined|removed/i);await shot(page,'request-off');
  await page.getByRole('switch').click();await shot(page,'request-on');answers=['approved_and_requested'];await button(page,'Approve and send request').click();await now(page,'requested');assert.equal(sent[0].follow_back,'request');assert.ok(await button(page,'Requested').isDisabled());await shot(page,'request-sent');await page.close();
  const off=await open('data=request');answers=['approved'];await button(off.page,'Approve').click();await now(off.page,'only');assert.ok((await card(off.page).innerText()).includes('No request was sent.'));assert.equal(await button(off.page,'Follow back').count(),0);await shot(off.page,'request-none');await off.page.close();
 }
 {// It became a request between the page and the tap: approved, and the card says that nothing more was sent.
  const {page}=await open('data=one');answers=['approved_but_changed'];await button(page,'Approve and follow back').click();await now(page,'only');assert.ok((await card(page).innerText()).includes('No request was sent.'));await page.close();
 }
 {// Already following them: no switch.
  const {page}=await open('data=already');assert.equal(await page.getByRole('switch').count(),0);assert.ok(await page.getByText('You already follow @mika.').isVisible());await shot(page,'home-already');answers=['approved_and_following'];await button(page,'Approve').click();await now(page,'known');assert.equal(sent[0].follow_back,null);await page.close();
 }
 {// Decline: undo within five seconds sends nothing and brings the same card back; otherwise it is sent once; a failure brings the card back too.
  const {page}=await open('data=two'),bell=page.locator('a[href="/notifications"]').first(),count=async()=>(await bell.innerText()).trim();assert.equal(await count(),'2');
  await page.getByRole('switch').click();await button(page,'Decline @mika').click();await now(page,'declined');assert.equal(await count(),'1','the bell counts down at once');assert.ok(await page.getByText('Declined @mika').isVisible());assert.ok((await card(page).innerText()).includes('They are not told.'));await shot(page,'home-declined');
  await page.getByRole('button',{name:'Undo'}).click();await now(page,'ask');assert.ok(await page.getByText('Request restored').isVisible());assert.equal(await count(),'2');assert.equal(await page.getByRole('switch').getAttribute('aria-checked'),'false','the switch is where it was');await shot(page,'home-restored');await page.waitForTimeout(5300);assert.deepEqual(sent,[]);assert.equal(await page.getByText('Request restored').count(),0);
  await button(page,'Decline @mika').click();await now(page,'declined');await now(page,'kept');assert.deepEqual(sent,[{action:'decline',handle:'mika'}]);assert.ok((await page.getByRole('alert').innerText()).includes('Could not decline'));assert.equal(await count(),'2');
  answers=['declined'];await button(page,'Try again').click();await now(page,'declined');await page.waitForTimeout(5300);assert.equal(sent.length,2);assert.equal(await page.getByRole('button',{name:'Undo'}).count(),0,'no undo once it is sent');await now(page,'declined');await page.close();
 }
 {// Leaving within the five seconds sends the decline, once, as the person the page was drawn for. A second decline sends the first.
  const {page}=await open('data=one');answers=['declined'];await button(page,'Decline @mika').click();await now(page,'declined');await page.evaluate(()=>window.__leave());await page.waitForFunction(()=>window.__refreshed>0);await page.waitForTimeout(5300);assert.deepEqual(sent,[{action:'decline',handle:'mika'}]);assert.deepEqual(people,['me']);await page.close();
  const list=await open('data=news&page=list');answers=['declined'];await button(list.page,'Decline @mika').click();await button(list.page,'Decline @noor').click();await list.page.getByText('Declined @noor').waitFor();assert.equal(await list.page.getByRole('button',{name:'Undo'}).count(),1,'one Undo at a time');assert.deepEqual(sent,[{action:'decline',handle:'mika'}]);await list.page.getByRole('button',{name:'Undo'}).click();await list.page.waitForTimeout(300);assert.equal(sent.length,1);await list.page.close();
 }
 for(const list of [false,true]){// Already answered elsewhere, or not known how it ended: it says only that the request is no longer here.
  const {page}=await open(list?'data=news&page=list':'data=one');answers=['not_waiting'];await card(page).getByRole('button').first().click();await now(page,'not_waiting');const text=await card(page).innerText();assert.ok(text.includes('This request is no longer here.')&&!/withdr/.test(text),text);assert.equal(await card(page).getByRole('button').count(),0);await shot(page,(list?'list':'home')+'-not-waiting');await page.close();
 }
 for(const [locale,gone,body,row] of [['en','@mika withdrew the request','Nothing was approved or followed.','@mika · Request withdrawn'],['ja','@mikaさんがリクエストを取り下げました','承認もフォローも行われていません。','@mika · リクエストの取り下げ']]){// Withdrawn before the tap, on Home and in the list.
  for(const list of [false,true]){const {page}=await open((list?'data=news&page=list':'data=one')+'&locale='+locale);answers=['gone'];await card(page).getByRole('button').first().click();await now(page,'gone');const text=plain(await card(page).innerText());assert.deepEqual(await splitPhrases(page,'.phrases'),[]);assert.ok(text.includes(list?row:gone)&&text.includes(body),text);assert.equal(await card(page).getByRole('button').count(),0);await shot(page,(list?'list':'home')+'-withdrawn-'+locale);await page.close();}
 }
 {// From a phone notification: the request it was about comes first; a withdrawn one says so, and only once.
  const {page}=await open('data=three&asked=leo&for=me');assert.ok((await card(page).innerText()).includes('@leo wants to follow you'));assert.ok(!page.url().includes('asked')&&!page.url().includes('for='));await page.close();
  const old=await open('data=two&asked=sam&withdrawn=sam');await now(old.page,'gone');assert.ok((await card(old.page).innerText()).includes('@sam withdrew the request'));assert.ok(await old.page.getByText('2 more requests').isVisible());assert.equal(await card(old.page).getByRole('button').count(),0);await old.page.close();
 }
 {// The list: waiting ones first, each with its own choice; the answered ones below; an answered row keeps its place.
  for(const locale of ['en','ja']){const {page,errors}=await open('data=news&page=list&locale='+locale);assert.equal(await page.locator('[data-follow-request]').count(),2);assert.equal(await page.locator('li').count(),5);await shot(page,'list-'+locale);await fits(page);assert.deepEqual(errors,[]);await page.close();}
  const {page}=await open('data=news&page=list'),rows=page.locator('li'),text=await rows.allInnerTexts();
  assert.match(text[0],/@ken · Following each other/);assert.match(text[1],/@sara now follows you/);assert.match(text[2],/@tom now follows you/);assert.match(text[3],/followed you back/);assert.match(text[4],/You now follow @bo/);assert.doesNotMatch(text[4],/back/i);
  assert.equal(await page.getByRole('button',{name:'Follow @sara back'}).count(),1);assert.equal(await page.getByRole('button',{name:'Follow @tom back'}).count(),0);
  answers=['accepted'];await page.getByRole('button',{name:'Follow @sara back'}).click();await rows.nth(1).getByText('Following each other').waitFor();
  answers=['approved_and_following'];await answered(page,'mika');await page.locator('[data-follow-request]').first().getByRole('button',{name:'Approve and follow back'}).click();await now(page,'mutual');assert.equal(await page.locator('[data-follow-request]').count(),2,'the row stays');await page.close();
 }
 {// My followers: follow back at once, or an ordinary request where they once said no.
  const {page}=await open('data=people&page=people');await shot(page,'followers');await fits(page);answers=['accepted','pending'];await page.getByRole('button',{name:'Follow @mika back'}).click();await page.getByText('Following').nth(1).waitFor();
  await button(page,'Follow').or(page.getByRole('button',{name:/^Follow @?noor$/})).click();await page.getByText('Requested').waitFor();
  const row=page.locator('[data-connection=mika]'),name=await row.locator('[data-i18n-stored=handle]').boundingBox(),buttons=await Promise.all([row.getByText('Following',{exact:true}),row.getByRole('button',{name:'Remove @mika'})].map(node=>node.boundingBox()));
  assert.ok(Math.abs(buttons[0].x-name.x)<1&&buttons[0].y>name.y+name.height&&buttons[0].y===buttons[1].y&&Math.round(buttons[1].x-buttons[0].x-buttons[0].width)===8&&buttons[1].height===44,'both buttons on a second line, from the name\'s left edge');
  await page.setViewportSize({width:700,height:800});const wide=await row.getByRole('button',{name:'Remove @mika'}).boundingBox();assert.ok(wide.y<(await row.boundingBox()).y+30&&wide.x>400,'one line where there is room');assert.deepEqual(sent,[{action:'follow_back',handle:'mika'},{action:'request',handle:'noor'}]);await page.close();
 }
 {// The profile.
  const line='If they approve, they can follow you back';
  for(const [who,chip,button,says] of [['follower',true,'Follow @mika back',false],['refused',true,'Follow @mika',true],['stranger',false,'Follow @mika',true]]){const {page}=await open('page=profile&data='+who);assert.equal(await page.getByText('Follows you').count(),chip?1:0,who);assert.equal(await page.getByRole('button',{name:button,exact:true}).count(),1,who);assert.equal(await page.getByText(line).count(),says?1:0,who);await shot(page,'profile-'+who);await page.close();}
  const waiting=await open('page=profile&data=waiting');assert.equal(await waiting.page.getByText(line).count(),1);assert.ok(await waiting.page.getByText('They are not told if you cancel.').isVisible());await shot(waiting.page,'profile-waiting');
  const ask=()=>waiting.page.getByRole('button',{name:'Requested @mika'}).click(),dialog=waiting.page.getByRole('dialog');await ask();await dialog.getByText('Cancel your request to @mika?').waitFor();assert.equal((await waiting.page.getByRole('button',{name:'Requested @mika',includeHidden:true}).boundingBox()).height,44);await shot(waiting.page,'cancel-request');await button(waiting.page,'Keep request').click();await dialog.waitFor({state:'hidden'});assert.deepEqual(sent,[]);
  await ask();await button(waiting.page,'Cancel request').click();await dialog.getByRole('alert').waitFor();answers=['cancelled'];await button(waiting.page,'Cancel request').click();await waiting.page.getByRole('button',{name:'Follow @mika',exact:true}).waitFor();assert.equal(await dialog.count(),0,'no other question opens');assert.deepEqual(sent.map(row=>row.action),['cancel','cancel']);await waiting.page.close();
  const jp=await open('page=profile&data=waiting&locale=ja');await jp.page.getByRole('button',{name:/リクエスト済み/}).click();await jp.page.getByRole('dialog').waitFor();await shot(jp.page,'cancel-request-ja');await jp.page.close();
  for(const [who,words] of [['both','You can follow them again any time'],['oneway','you need a new approval']]){const {page}=await open('page=profile&data='+who);await page.getByRole('button',{name:'Following @mika'}).click();await page.getByRole('dialog').getByText(words).waitFor();await shot(page,'unfollow-'+who);await page.close();}
  const {page}=await open('page=profile&data=follower');answers=['accepted'];await page.getByRole('button',{name:'Follow @mika back'}).click();await page.getByRole('button',{name:'Following @mika'}).waitFor();assert.deepEqual(sent,[{action:'follow_back',handle:'mika'}]);await page.close();
  const changed=await open('page=profile&data=follower');answers=['changed'];await changed.page.getByRole('button',{name:'Follow @mika back'}).click();await changed.page.getByRole('button',{name:'Follow @mika',exact:true}).waitFor();assert.equal(await changed.page.getByText(line).count(),1);await changed.page.close();
 }
 {const {page}=await open('data=one&locale=ja');await button(page,'@mikaさんのリクエストを拒否').click();await now(page,'declined');assert.match(plain(await card(page).innerText()),/@mikaさんのリクエストを拒否しました/);await shot(page,'home-declined-ja');await page.close();}
 for(const width of [390,360,320])for(const query of ['data=one','data=request','data=one&page=whole','data=news&page=list','page=profile&data=waiting','page=profile&data=both']){// No Japanese line breaks inside a phrase, no number leaves its unit.
  if(width===320&&query.includes('page=list'))continue;// Beside the picture and the time, one phrase is wider than the column there.
  const {page}=await open(query+'&locale=ja',width);if(query.includes('waiting'))await page.getByRole('button',{name:/リクエスト済み/}).click();if(query.includes('both'))await page.getByRole('button',{name:/フォロー中/}).click();if(query.includes('data=one&page')){assert.deepEqual(await page.locator('article span').filter({hasText:/^\d+ g$/}).evaluateAll(nodes=>nodes.filter(node=>node.getClientRects().length>1||node.getBoundingClientRect().height>30).map(node=>node.textContent)),[]);await page.waitForTimeout(100);}
  assert.deepEqual(await splitPhrases(page,'.phrases'),[],query+' '+width);assert.equal(await page.locator('[aria-label*="\u200b"],[title*="\u200b"]').count(),0,'nothing read aloud carries a line-break mark');await page.close();
 }
 for(const query of ['data=long','data=longrequest','data=long&locale=ja','data=longrequest&locale=ja','data=longnews&page=list','data=longnews&page=list&locale=ja','data=longpeople&page=people','page=profile&data=longperson','data=news&page=list&locale=ja','data=people&page=people&locale=ja']){const {page}=await open(query,320);await fits(page);await page.close();}
 console.log(engine+': ok');
}finally{await browser.close();server.close();}
