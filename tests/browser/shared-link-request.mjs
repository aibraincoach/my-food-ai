// Shared meal link between two team accounts: the second opens it signed out,
// signs in, and must get a waiting request, never a follow (#1905).
// MODE=stack (loopback only) or MODE=production (one run, team accounts only).
// Env: ORIGIN SUPA_URL SUPA_KEY A_EMAIL A_PASSWORD B_EMAIL B_PASSWORD OUT.
// OUT holds account names and pictures: keep it outside the repository.
// It logs two waters, cancels the request, deletes both, and never approves:
// unfollowing after approval leaves an opt-out the app cannot clear.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServerClient} from '@supabase/ssr';
import {mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const {ORIGIN,SUPA_URL,SUPA_KEY,MODE,OUT}=process.env;
if(MODE==='production'){assert.equal(ORIGIN,'https://noexcusesfoodapp.tech');assert.equal(new URL(SUPA_URL).host,'ukudowbsfmofisekahqb.supabase.co');}
else{assert.equal(MODE,'stack');for(const u of[ORIGIN,SUPA_URL])assert.equal(new URL(u).hostname,'127.0.0.1');}
assert.ok(OUT,'OUT is required');mkdirSync(OUT,{recursive:true,mode:0o700});
const result={host:ORIGIN,mode:MODE,started:new Date().toISOString(),steps:{},cleanup:{}};
const save=()=>writeFileSync(OUT+'/result.private.json',JSON.stringify(result,null,1)+'\n',{mode:0o600});
const cookies=jar=>[...jar].map(([n,v])=>n+'='+v).join('; ');
const absorb=(jar,r)=>{for(const line of r.headers.getSetCookie()){const pair=line.split(';',1)[0],at=pair.indexOf('='),v=pair.slice(at+1);if(v)jar.set(pair.slice(0,at),v);else jar.delete(pair.slice(0,at));}};
async function send(path,{method='GET',jar,body}={}){const r=await fetch(ORIGIN+path,{method,redirect:'manual',cache:'no-store',headers:{Origin:ORIGIN,...(jar?{Cookie:cookies(jar)}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(25000)});return{status:r.status,headers:r.headers,raw:r,text:await r.text()};}
const db=jar=>createServerClient(SUPA_URL,SUPA_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:rows=>{for(const{name,value}of rows)value?jar.set(name,value):jar.delete(name);}}});
const good=(r,label)=>{if(r.error)throw Error(label);return r.data;};
async function signIn(email,password){const jar=new Map(),c=db(jar),d=good(await c.auth.signInWithPassword({email,password}),'sign-in failed');const p=good(await c.from('profiles').select('id,handle').eq('id',d.user.id).single(),'profile read failed');return{jar,c,id:p.id,handle:p.handle};}
const A=await signIn(process.env.A_EMAIL,process.env.A_PASSWORD),B=await signIn(process.env.B_EMAIL,process.env.B_PASSWORD);
const state=async()=>{const d=good(await B.c.rpc('social_person',{p_handle:A.handle}),'follow state read failed');return(Array.isArray(d)?d[0]:d)?.follow_state??null;};
const act=async(who,handle,action)=>{const r=await send('/api/social/follow',{method:'POST',jar:who.jar,body:{handle,action}});return r.status;};
// Its own headless Firefox over WebDriver BiDi. The session and profile always go.
async function firefox(){
 const profile=OUT+'/firefox-profile';mkdirSync(profile,{mode:0o700});
 const {DISPLAY,...env}=process.env,child=spawn('firefox',['--headless','--no-remote','--profile',profile,'--remote-debugging-port','9378'],{stdio:['ignore','ignore','pipe'],env});
 let ws,seq=0;const pending=new Map();
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timed out'));},30000);pending.set(id,m=>{clearTimeout(timer);m.type==='error'?reject(Error(method+': '+m.error)):resolve(m.result);});ws.send(JSON.stringify({id,method,params}));});
 const close=async()=>{try{if(ws?.readyState===1)await call('session.end');}catch{}ws?.close();if(child.exitCode===null){const gone=new Promise(done=>child.once('close',done));child.kill('SIGTERM');const force=setTimeout(()=>child.kill('SIGKILL'),4000);await gone;clearTimeout(force);}rmSync(profile,{recursive:true,force:true});};
 try{
  const url=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Firefox did not start')),20000);child.once('error',reject);child.stderr.on('data',b=>{const m=String(b).match(/WebDriver BiDi listening on (ws:\S+)/);if(m){clearTimeout(timer);resolve(m[1]+'/session');}});});
  ws=new WebSocket(url);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=()=>reject(Error('BiDi connection failed'));});
  ws.onmessage=e=>{const m=JSON.parse(e.data),done=pending.get(m.id);if(done){pending.delete(m.id);done(m);}};
  await call('session.new',{capabilities:{}});
  const page=async()=>{
   const {userContext}=await call('browser.createUserContext'),{context}=await call('browsingContext.create',{type:'tab',userContext});
   await call('browsingContext.setViewport',{context,viewport:{width:390,height:844}});
   const evaluate=async expression=>{const r=await call('script.evaluate',{expression:'JSON.stringify(('+expression+')??null)',target:{context},awaitPromise:true});if(r.type==='exception')throw Error('page script failed');return JSON.parse(r.result.value);};
   return{evaluate,
    goto:url=>call('browsingContext.navigate',{context,url,wait:'complete'}),
    async wait(expression,ms){const end=Date.now()+ms;while(Date.now()<end){if(await evaluate(expression))return;await new Promise(done=>setTimeout(done,150));}throw Error('page did not get ready');},
    async screenshot(name){const r=await call('browsingContext.captureScreenshot',{context});writeFileSync(OUT+'/'+name+'.png',Buffer.from(r.data,'base64'),{mode:0o600});},
    close:()=>call('browser.removeUserContext',{userContext})};
  };
  return{page,close};
 }catch(error){await close();throw error;}
}
let browser;const meals=[],pages=[];
const shot=async(who,path,name,expect,absent=[])=>{const p=await browser.page();pages.push(p);await p.goto(ORIGIN+'/privacy');await p.evaluate('('+JSON.stringify([...who.jar].filter(([n])=>n.startsWith('sb-')))+').forEach(([n,v])=>{document.cookie=n+"="+v+"; Path=/; SameSite=Lax'+(ORIGIN.startsWith('https:')?'; Secure':'')+'"})');await p.goto(ORIGIN+path);try{await p.wait('document.body.innerText.includes('+JSON.stringify(expect)+')',20000);}catch(e){result.screen=await p.evaluate('location.pathname+" | "+document.body.innerText.slice(0,500)');await p.screenshot(name+'-timeout');throw e;}const text=await p.evaluate('document.body.innerText');for(const a of absent)assert.ok(!text.includes(a),name+': unwanted text');await p.screenshot(name);return text;};
try{
 const before=await state();result.steps[1]={before};assert.equal(before,null,'B must start without a follow or request');
 const water=async visibility=>{const r=await send('/api/intake/post',{method:'POST',jar:A.jar,body:{operation_id:randomUUID(),owner_id:A.id,tile:0,ml:250,time_zone:'UTC',eaten_at:new Date().toISOString()}});assert.equal(r.status,201,'water entry');const id=JSON.parse(r.text).post_id;meals.push(id);assert.equal((await send('/api/posts/'+id+'/visibility',{method:'PATCH',jar:A.jar,body:{visibility}})).status,200);return id;};
 const open=await water('everyone'),closed=await water('followers');
 result.steps[2]={everyone:'ready',followers:'ready'};
 const sees=async id=>(good(await B.c.rpc('read_social_cards',{p_post_id:id}),'card read failed')??[]).length===1;
 // The page streams, so a refused meal still answers 200. Judge the content.
 const opens=async id=>{const t=(await send('/social/'+id,{jar:B.jar})).text.replaceAll('\\"','"');return t.includes('"postId":"'+id+'"')?'meal':t.includes('NEXT_HTTP_ERROR_FALLBACK;404')?'not found':'unclear';};
 assert.equal(await sees(closed),false,'Followers meal visible before anything');
 const code=good(await A.c.from('posts').select('share_code').eq('id',open).single(),'code').share_code;
 const minted=await send('/api/share-attribution',{method:'POST',jar:A.jar,body:{id:open,kind:'meal',private:false}});assert.equal(minted.status,200,'link token');
 const visitor=new Map(),landing=await send('/m/'+code+'?s='+JSON.parse(minted.text).token);absorb(visitor,landing.raw);assert.equal(landing.status,307);assert.ok(visitor.has('__Host-mfa-share'),'link cookie');
 const target='/social/'+open,signedOut=await send(target,{jar:visitor});assert.equal(signedOut.status,200,'shared meal signed out');
 const form=await send('/sign-in?returnTo='+encodeURIComponent(target),{jar:visitor}),entry=form.text.match(/<form(?![^>]*id="entry-moves")[^>]*>[^]*?<\/form>/)?.[0]??'',plain=text=>text.replaceAll('&quot;','"').replaceAll('&#x27;',"'").replaceAll('&amp;','&'),hidden=[...entry.matchAll(/<input type="hidden" name="([^"]+)"(?: value="([^"]*)")?/g)].map(m=>[plain(m[1]),plain(m[2]??'')]);assert.ok(hidden.some(([name])=>name.startsWith('$ACTION')),'sign-in form');
 const data=new FormData();for(const[k,v]of [...hidden,...Object.entries({intent:'password',email:process.env.B_EMAIL,password:process.env.B_PASSWORD,returnTo:target})])data.set(k,v);
 const signed=await fetch(ORIGIN+'/sign-in',{method:'POST',redirect:'manual',headers:{Origin:ORIGIN,Cookie:cookies(visitor)},body:data,signal:AbortSignal.timeout(25000)});await signed.text();absorb(visitor,signed);
 const to=signed.headers.get('location');result.steps[3]={signInStatus:signed.status,returnsToMeal:!!to&&new URL(to,ORIGIN).pathname===target};assert.equal(signed.status,303);assert.ok(result.steps[3].returnsToMeal);
 B.jar.clear();for(const[k,v]of visitor)B.jar.set(k,v);B.c=db(B.jar);
 const waiting=await state();result.steps[4]={state:waiting,sharedMeal:await opens(open),everyoneCard:await sees(open),followersCard:await sees(closed),followersPage:await opens(closed)};save();
 assert.equal(waiting,'pending');assert.equal(result.steps[4].sharedMeal,'meal');assert.equal(result.steps[4].everyoneCard,true);assert.equal(result.steps[4].followersCard,false);assert.equal(result.steps[4].followersPage,'not found');
 const list=good(await B.c.rpc('read_profile_cards',{p_author_handle:A.handle,p_before_eaten:null,p_before_id:null,p_limit:21}),'profile cards').map(c=>c.id);
 result.steps[4].profileHasEveryone=list.includes(open);result.steps[4].profileHasFollowers=list.includes(closed);assert.ok(list.includes(open)&&!list.includes(closed));
 browser=await firefox();
 await shot(B,'/people/'+A.handle+'?lang=en','b-profile-waiting','Requested');result.steps[4].button='Requested';
 await shot(A,'/notifications/requests'+'?lang=en','a-request',B.handle);
 // PM, Dec 25 10:22Z: no approval here. Cancelling leaves no opt-out, so the pair stays usable.
 assert.equal(await act(B,A.handle,'cancel'),200);
 result.steps[5]={stateAfterCancel:await state(),followersCard:await sees(closed)};assert.deepEqual(result.steps[5],{stateAfterCancel:null,followersCard:false});
 result.passed=true;
}catch(e){result.passed=false;result.error=String(e?.message??e).slice(0,300);}
finally{
 // Put back: no meals, no follow.
 try{const s=await state();if(s==='pending')await act(B,A.handle,'cancel');result.cleanup.followAfter=await state();}catch(e){result.cleanup.followError=String(e.message);}
 for(const id of new Set(meals))try{const r=await send('/api/posts/'+id,{method:'DELETE',jar:A.jar});(result.cleanup.mealsDeleted??=[]).push(r.status);}catch{(result.cleanup.mealsDeleted??=[]).push('error');}
 try{result.cleanup.mealsLeft=good(await A.c.from('posts').select('id').in('id',meals.length?meals:[randomUUID()]).is('deleted_at',null),'left').length;}catch{}
 for(const p of pages)await p.close().catch(()=>{});await browser?.close().catch(()=>{});save();
}
// What was on screen stays in the private file.
console.log(JSON.stringify({...result,screen:undefined},null,1));process.exit(result.passed?0:1);
