// Actual built-app/Auth/SQL gate; owned loopback fixtures only, no model/photo.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {readdirSync,readFileSync} from 'node:fs';
import {get as httpGet} from 'node:http';
import {createClient} from '@supabase/supabase-js';
import {createServerClient} from '@supabase/ssr';
import {NextURL} from 'next/dist/server/web/next-url.js';
import {abortSignals} from '../src/lib/cancellation.ts';
const hash=value=>createHash('sha256').update(value).digest('hex');
const checked=(result,label)=>{if(result.error)throw Error(label);return result.data;};
const ok=(condition,label)=>assert.ok(Boolean(condition),label);
async function textBounded(response,limit=2097152){const reader=response.body?.getReader();if(!reader)return'';const decoder=new TextDecoder();let size=0,text='';try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>limit){void reader.cancel().catch(()=>{});throw Error('HTTP evidence exceeded its fixed body bound');}text+=decoder.decode(part.value,{stream:true});}return text+decoder.decode();}finally{reader.releaseLock();}}
async function json(response){try{return JSON.parse(await textBounded(response,16384));}catch{throw Error('Attribution response was not bounded JSON');}}
function absorb(jar,response){for(const line of response.headers.getSetCookie()){const pair=line.split(';',1)[0],at=pair.indexOf('=');if(at>0){const name=pair.slice(0,at),value=pair.slice(at+1);if(value)jar.set(name,value);else jar.delete(name);}}}
const cookie=jar=>[...jar].map(([name,value])=>name+'='+value).join('; ');
function client(signal,service=true){return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,service?process.env.SUPABASE_SECRET_KEY:process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>fetch(input,{...init,signal})}});}

// Node fetch supplies sec-fetch-mode=cors even when a navigate value is
// passed. Use the owned loopback HTTP server with document-navigation headers.
function navigate(url,signal,jar){
 const target=new URL(url);
 ok(target.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(target.hostname),'Loopback navigation required');
 return new Promise((resolve,reject)=>{
  const headers={'Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document','Sec-Fetch-Site':'cross-site','Sec-Fetch-User':'?1',
   ...(jar?{Cookie:cookie(jar)}:{})};
  httpGet(target,{headers,signal},reply=>{
   const chunks=[];
   let bytes=0;
   reply.on('data',chunk=>{
    bytes+=chunk.length;
    if(bytes>4096)reply.destroy(Error('Navigation response exceeded its body bound'));
    else chunks.push(chunk);
   });
   reply.on('error',reject);
   reply.on('end',()=>{
    const raw=new Headers();
    for(let i=0;i<reply.rawHeaders.length;i+=2)raw.append(reply.rawHeaders[i],reply.rawHeaders[i+1]);
    resolve(new Response(bytes?Buffer.concat(chunks):null,{status:reply.statusCode,headers:raw}));
   });
  }).on('error',reject);
 });
}

test('built Edge landing excludes node:timers/promises and the Node capture graph',()=>{
 const directory='.next/server/edge';
 const files=readdirSync(directory,{recursive:true});
 const scripts=files.filter(name=>name.endsWith('.js'));
 assert.ok(scripts.length,'Built Edge scripts missing');
 const supportedBuiltins=new Set(['node:async_hooks','node:buffer','node:events','node:assert','node:util']);
 let landing=false;
 for(const name of scripts){
  const code=readFileSync(directory+'/'+name,'utf8');
  landing ||= code.includes('/api/share-attribution/land');
  const unsupported=[...code.matchAll(/['"]((?:node:)[^'"]+)['"]/g)]
   .map(match=>match[1]).filter(module=>!supportedBuiltins.has(module));
  assert.deepEqual(unsupported,[], 'Unsupported Node dependency in Edge script '+name);
 }
 assert.ok(landing,'Built Edge output does not contain the share capture hop');
 // The existing middleware has unrelated admin paths. Inspect mapped sources
 // to detect the attribution capture dependency chain regardless of bundling.
 const sources=[];
 function addSources(map){sources.push(...(map.sources??[]));for(const section of map.sections??[])if(section.map)addSources(section.map);}
 for(const name of files.filter(name=>name.endsWith('.js.map')))addSources(JSON.parse(readFileSync(directory+'/'+name,'utf8')));
 assert.ok(sources.some(source=>source.endsWith('/src/lib/sharing/attribution-landing.ts')),'Edge attribution source map missing');
 const captureGraph=sources.filter(source=>/\/src\/lib\/(sharing\/attribution-server|posts\/items|fdc\/client)\.ts$/.test(source));
 assert.deepEqual(captureGraph,[], 'Node capture modules reached the Edge output');
});

test('actual built m route handles tagged, malformed and direct unknown code without metadata500',{timeout:30000},async t=>{
 ok(process.env.MFA_TEST_DISPOSABLE==='1'&&process.env.ALLOW_SHARED_DB_TESTS==='1','Owned disposable fixture admission required');
 const origin=new URL(process.env.APP_URL).origin;ok(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Loopback app required');
 const scope=abortSignals.scope([t.signal],25000);
 try{
  for(const query of ['?s='+ 'A'.repeat(22),'?s=bad','?s='+ 'A'.repeat(22)+'&s='+ 'B'.repeat(22)]){
   const response=await navigate(origin+'/m/23456789'+query,AbortSignal.any([scope.signal,AbortSignal.timeout(8000)]));
   ok(response.status===307,'Tagged m route did not strip before lookup');ok(response.headers.get('location')===new NextURL(origin+'/m/23456789').href,'Tagged m destination changed');
   const cookie=response.headers.getSetCookie().find(value=>value.startsWith('__Host-mfa-share='));
   if(query==='?s='+ 'A'.repeat(22)){ok(cookie&&cookie.startsWith('__Host-mfa-share='+hash('A'.repeat(22))+';'),'Tagged m digest missing');ok(/;\s*HttpOnly/i.test(cookie)&&/;\s*Secure/i.test(cookie)&&/;\s*SameSite=Lax/i.test(cookie),'Tagged m cookie privacy changed');}else ok(!cookie,'Malformed m tag supplied a cookie');
   ok((await textBounded(response,4096)).length===0,'Tagged m redirect acquired content');
  }
  const invalid=await fetch(origin+'/m/invalid',{redirect:'manual',signal:AbortSignal.any([scope.signal,AbortSignal.timeout(8000)])});ok(invalid.status===404,'Invalid untagged m code contract changed');await textBounded(invalid,4096);
 }finally{scope.dispose();}
});

test('actual opaque landing→verified signin→first capture, private consent, quota, retention and owned cleanup',{timeout:120000},async t=>{
 ok(process.env.MFA_TEST_DISPOSABLE==='1'&&process.env.ALLOW_SHARED_DB_TESTS==='1','Owned disposable fixture admission required');
 for(const key of['APP_URL','NEXT_PUBLIC_SUPABASE_URL','SUPABASE_DB_URL']){let admitted=false;try{admitted=['127.0.0.1','localhost','[::1]'].includes(new URL(process.env[key]).hostname);}catch{}ok(admitted,'Loopback fixture endpoints required');}
 const origin=new URL(process.env.APP_URL).origin,whole=abortSignals.scope([t.signal],120000),main=abortSignals.scope([whole.signal],90000),db=client(main.signal),accounts=[],posts=[];let phase='SETUP',primary;
 const send=(path,{method='GET',jar,body}={})=>fetch(origin+path,{method,redirect:'manual',headers:{Origin:origin,...(jar?{Cookie:cookie(jar)}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:main.signal});
 async function account(){const suffix=randomUUID().replaceAll('-',''),entry={email:'attribution-'+suffix+'@example.com',password:randomBytes(24).toString('hex'),handle:'attr_'+suffix.slice(0,16),id:null};const data=checked(await db.auth.admin.createUser({email:entry.email,password:entry.password,email_confirm:true}),'Fresh local Auth creation failed');ok(data.user?.id,'Fresh local Auth identity missing');entry.id=data.user.id;accounts.push(entry);checked(await db.from('profiles').insert({id:entry.id,handle:entry.handle}),'Fresh local profile failed');return entry;}
 async function ownerSession(entry){const jar=new Map(),auth=createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{global:{fetch:(input,init)=>fetch(input,{...init,signal:main.signal})},cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:values=>{for(const value of values)jar.set(value.name,value.value);}}});const data=checked(await auth.auth.signInWithPassword({email:entry.email,password:entry.password}),'Fresh owner signin failed');ok(data.user?.id===entry.id,'Fresh owner session mismatch');return jar;}
 async function water(entry,jar,visibility){const operation=randomUUID(),response=await send('/api/intake/post',{method:'POST',jar,body:{operation_id:operation,owner_id:entry.id,tile:0,ml:250,time_zone:'UTC',eaten_at:new Date().toISOString()}});ok(response.status===201,'Model-free water API failed');const data=await json(response);ok(typeof data.post_id==='string','Water receipt missing');posts.push(data.post_id);const changed=await send('/api/posts/'+data.post_id+'/visibility',{method:'PATCH',jar,body:{visibility}});ok(changed.status===200,'Water visibility API failed');await textBounded(changed,16384);const row=checked(await db.from('posts').select('user_id,status,visibility').eq('id',data.post_id).single(),'Water readback failed');ok(row.user_id===entry.id&&row.status==='ready'&&row.visibility===visibility,'Water fixture not authoritative ready content');return data.post_id;}
 async function mint(entryJar,id,privateLink=false){const response=await send('/api/share-attribution',{method:'POST',jar:entryJar,body:{id,kind:'meal',private:privateLink}});ok(response.status===200,'Attribution issue API failed');const data=await json(response);ok(typeof data.token==='string'&&/^[A-Za-z0-9_-]{22}$/.test(data.token),'Opaque token shape failed');return data.token;}
 async function landing(path,token){const response=await navigate(origin+path+'?s='+token,main.signal),jar=new Map();absorb(jar,response);ok(response.status===307,'Landing was not a clean redirect');ok(response.headers.get('location')===new NextURL(origin+path).href,'Landing changed the content address');const line=response.headers.getSetCookie().find(value=>value.startsWith('__Host-mfa-share='));ok(line&&/;\s*HttpOnly/i.test(line)&&/;\s*Secure/i.test(line)&&/;\s*SameSite=Lax/i.test(line)&&/;\s*Path=\//i.test(line)&&/;\s*Max-Age=2592000/i.test(line),'Pending cookie attributes failed');const body=await textBounded(response,4096);return{jar,shape:{status:response.status,cache:response.headers.get('cache-control'),referrer:response.headers.get('referrer-policy'),robots:response.headers.get('x-robots-tag'),body:body.length?'nonempty':'empty'}};}
 // A real native server-action form, not a synthetic public capture endpoint.
 async function signin(entry,jar,target){const get=await send('/sign-in?returnTo='+encodeURIComponent(target),{jar});ok(get.status===200,'Signin form unavailable');const html=await textBounded(get),fields=[...new Set([...html.matchAll(/name="(\$ACTION_ID_[a-f0-9]{40,64})"/g)].map(match=>match[1]))];ok(fields.length===1,'Signin native action binding ambiguous');const form=new FormData();form.set(fields[0],'');form.set('email',entry.email);form.set('password',entry.password);form.set('returnTo',target);const response=await fetch(origin+'/sign-in',{method:'POST',redirect:'manual',headers:{Origin:origin,Cookie:cookie(jar)},body:form,signal:main.signal});ok(response.status===303,'Verified signin did not redirect');ok(new URL(response.headers.get('location'),origin).pathname===target,'Signin lost the same shared destination');absorb(jar,response);await textBounded(response,16384);ok(!jar.has('__Host-mfa-share'),'Terminal attribution did not clear its pending cookie');}
 const receipt=async entry=>checked(await db.from('share_attributions').select('sharer_id,token_hash,target_private').eq('new_user_id',entry.id).maybeSingle(),'Attribution receipt read failed');
 const projection=async entry=>checked(await db.rpc('read_attributed_sharer',{p_viewer:entry.id}),'Current suggestion read failed');
 const follow=async(follower,followee)=>checked(await db.from('follows').select('status')
  .eq('follower_id',follower.id).eq('followee_id',followee.id).maybeSingle(),'Follow read failed');
 async function unfollow(jar,owner){
  const response=await send('/api/social/follow',{method:'POST',jar,body:{handle:owner.handle,action:'unfollow'}});
  ok(response.status===200&&(await json(response)).result===true,'Ordinary unfollow failed');
 }
 try{
  const owner=await account(),publicViewer=await account(),invalidViewer=await account(),privateViewer=await account(),ownerJar=await ownerSession(owner);
  const publicMeal=await water(owner,ownerJar,'everyone');await water(owner,ownerJar,'everyone');const privateMeal=await water(owner,ownerJar,'only_me');
  const publicTag=await mint(ownerJar,publicMeal),otherTag=await mint(ownerJar,publicMeal),expiredTag=await mint(ownerJar,publicMeal);ok(publicTag!==otherTag&&publicTag!==expiredTag,'Fresh copies reused a token');
  checked(await db.from('share_tokens').update({created_at:new Date(Date.now()-31*86400000).toISOString()}).eq('hash',hash(expiredTag)).eq('sharer_id',owner.id),'Expiry fixture update failed');
  phase='M_CODE_LANDING';const publicCode=checked(await db.from('posts').select('share_code').eq('id',publicMeal).single(),'Exact public share code read failed').share_code;ok(/^[2-9A-HJ-NP-Za-km-z]{8}$/.test(publicCode),'Public code shape changed');await landing('/m/'+publicCode,publicTag);const resolved=await send('/m/'+publicCode);ok(resolved.status===307&&new URL(resolved.headers.get('location'),origin).href===origin+'/social/'+publicMeal,'Clean m code did not resolve exact owned meal');await textBounded(resolved,4096);
  phase='LANDING_CLASSES';const path='/social/'+publicMeal,known=await landing(path,publicTag),unknown=await landing(path,randomBytes(16).toString('base64url')),expired=await landing(path,expiredTag);ok(JSON.stringify(known.shape)===JSON.stringify(unknown.shape)&&JSON.stringify(known.shape)===JSON.stringify(expired.shape),'Landing validity changed transport class');ok(known.jar.get('__Host-mfa-share')===hash(publicTag),'Pending cookie was not opaque token digest');
  phase='FIRST_AUTH_CAPTURE';await signin(publicViewer,known.jar,path);let first=await receipt(publicViewer);ok(first?.sharer_id===owner.id&&first.token_hash===hash(publicTag)&&first.target_private===false,'Verified first Auth capture mismatch');const again=await landing(path,otherTag);await signin(publicViewer,again.jar,path);first=await receipt(publicViewer);ok(first?.token_hash===hash(publicTag),'Later signin overwrote first attribution');
  ok((await follow(publicViewer,owner))?.status==='accepted'&&await follow(owner,publicViewer)===null,'Verified sign-in must accept exactly the forward follow');
  ok(await projection(publicViewer)===null,'Already followed public sharer stays in onboarding suggestions');
  phase='INVALID_NO_WRITE';for(const candidate of[unknown,expired]){await signin(invalidViewer,candidate.jar,path);ok(await receipt(invalidViewer)===null,'Invalid/expired capture wrote an attribution');}
  phase='SIGNED_IN_LANDING';
  const signedViewer=await account(),signedJar=await ownerSession(signedViewer);
  async function openWhileSignedIn(jar,address,token){
   const edge=await navigate(origin+address+'?s='+token,main.signal,jar);
   const location=edge.headers.get('location');
   const hop=location ? new URL(location,origin) : null;
   const hideCapability=value=>value?.replace(/^\/s\/[^/?]+/,'/s/[private]');
   const clean=new NextURL(origin+address);
   const actual={status:edge.status,origin:hop?.origin,pathname:hideCapability(hop?.pathname),
    to:hideCapability(hop?.searchParams.get('to')),cookies:[...jar.keys()]};
   ok(edge.status===307&&hop?.origin===clean.origin&&hop.pathname==='/api/share-attribution/land'&&
    hop.searchParams.get('to')===address,'Signed-in landing did not take the exact capture hop: '+JSON.stringify(actual));
   absorb(jar,edge);
   await textBounded(edge,4096);
   const response=await navigate(hop,main.signal,jar);
   ok(response.status===303&&response.headers.get('location')===clean.href,'Signed-in capture did not continue to the clean address');
   ok(response.headers.getSetCookie().some(line=>line.startsWith('__Host-mfa-share=;')&&/Max-Age=0/i.test(line)),'Signed-in landing did not clear the pending cookie');
   absorb(jar,response);
   await textBounded(response,4096);
  }
  await openWhileSignedIn(signedJar,path,randomBytes(16).toString('base64url'));
  ok(await follow(signedViewer,owner)===null&&await receipt(signedViewer)===null,'Unknown tag produced a follow or receipt');
  await openWhileSignedIn(ownerJar,path,publicTag);
  ok(await receipt(owner)===null,'Opening your own link produced a receipt');
  for(const address of ['/m/'+publicCode,path]){
   await openWhileSignedIn(signedJar,address,publicTag);
   ok((await follow(signedViewer,owner))?.status==='accepted'&&await follow(owner,signedViewer)===null,'Signed-in landing did not accept only the forward follow');
  }
  ok((await receipt(signedViewer))?.token_hash===hash(publicTag),'Repeated landing changed the first receipt');
  await unfollow(signedJar,owner);
  await openWhileSignedIn(signedJar,path,otherTag);
  ok(await follow(signedViewer,owner)===null,'Signed-in landing overrode unfollow opt-out');
  // Perplexity (62337e71): the viewer above already holds a first receipt, so
  // "already attributed" would hide a missing opt-out check. A fresh account
  // follows and unfollows before any receipt exists; only the opt-out can stop the follow.
  const optOutViewer=await account(),optOutJar=await ownerSession(optOutViewer);
  const requested=await send('/api/social/follow',{method:'POST',jar:optOutJar,body:{handle:owner.handle,action:'request'}});
  ok(requested.status===200,'Opt-out fixture follow failed');await json(requested);
  ok((await follow(optOutViewer,owner))?.status==='accepted','Opt-out fixture did not follow the public sharer');
  await unfollow(optOutJar,owner);
  ok(await follow(optOutViewer,owner)===null&&await receipt(optOutViewer)===null,'Opt-out fixture must start unfollowed with no receipt');
  await openWhileSignedIn(optOutJar,path,publicTag);
  ok((await receipt(optOutViewer))?.token_hash===hash(publicTag),'Landing after the opt-out recorded no first receipt');
  ok(await follow(optOutViewer,owner)===null,'Signed-in landing overrode an unfollow made before any attribution');
  phase='PRIVATE_GRANT';const create=await send('/api/social/'+privateMeal+'/link',{method:'POST',jar:ownerJar,body:{showName:true}});ok(create.status===200,'Private grant creation failed');const grant=await json(create);ok(typeof grant.secret==='string'&&/^[A-Za-z0-9]{22}$/.test(grant.secret),'Private grant shape failed');const privateTag=await mint(ownerJar,privateMeal,true),privatePath='/s/'+grant.secret;
  const transplant=await landing(path,privateTag);await signin(invalidViewer,transplant.jar,path);ok(await receipt(invalidViewer)===null,'Transplanted private tag revealed its owner');const forged=await landing(privatePath,privateTag);forged.jar.set('__Host-mfa-share',hash(privateTag)+'.'+'f'.repeat(64));await signin(invalidViewer,forged.jar,privatePath);ok(await receipt(invalidViewer)===null,'Forged capability digest captured');
  const validPrivate=await landing(privatePath,privateTag);ok(validPrivate.jar.get('__Host-mfa-share')===hash(privateTag)+'.'+hash(grant.secret),'Private landing did not bind the exact capability');await signin(privateViewer,validPrivate.jar,privatePath);ok((await receipt(privateViewer))?.target_private===true,'Private capture not recorded');ok((await follow(privateViewer,owner))?.status==='accepted'&&await follow(owner,privateViewer)===null,'Exact consenting private link must accept only the forward follow');
  ok(await projection(privateViewer)===null,'Already followed private sharer stays in onboarding suggestions');
  await unfollow(validPrivate.jar,owner);
  ok(await follow(privateViewer,owner)===null,'Private viewer remains followed after unfollow');
  ok((await projection(privateViewer))?.id===owner.id,'Consenting private sharer should be eligible again after unfollow');
  for(const state of[{enabled:true,showName:false},{enabled:false,showName:true}]){const changed=await send('/api/social/'+privateMeal+'/link',{method:'PATCH',jar:ownerJar,body:state});ok(changed.status===200,'Grant state API failed');await textBounded(changed,16384);ok(await projection(privateViewer)===null,'Private consent/revocation did not suppress suggestion');const refused=await landing(privatePath,privateTag);await signin(invalidViewer,refused.jar,privatePath);ok(await receipt(invalidViewer)===null,'Disabled/name-OFF private capture wrote');}
  const replace=await send('/api/social/'+privateMeal+'/link',{method:'POST',jar:ownerJar,body:{showName:true}});ok(replace.status===200,'Grant replacement API failed');await json(replace);ok(await projection(privateViewer)===null,'Old private receipt survived replacement consent');const stale=await landing(privatePath,privateTag);await signin(invalidViewer,stale.jar,privatePath);ok(await receipt(invalidViewer)===null,'Replaced capability capture wrote');
  phase='CURRENT_PUBLIC_TARGET';
  ok(await follow(invalidViewer,owner)===null,'Invalid attribution created a follow');
  await unfollow(again.jar,owner);
  const afterUnfollow=await landing(path,otherTag);await signin(publicViewer,afterUnfollow.jar,path);
  ok(await follow(publicViewer,owner)===null,'A tagged sign-in silently reversed an explicit unfollow');
  ok((await projection(publicViewer))?.id===owner.id,'Public attribution is not eligible before hiding its target');
  const hide=await send('/api/posts/'+publicMeal+'/visibility',{method:'PATCH',jar:ownerJar,body:{visibility:'only_me'}});ok(hide.status===200,'Public target hide failed');await textBounded(hide,16384);ok(await projection(publicViewer)===null,'Hidden target revealed public-active sharer');const restore=await send('/api/posts/'+publicMeal+'/visibility',{method:'PATCH',jar:ownerJar,body:{visibility:'everyone'}});ok(restore.status===200,'Public target restoration failed');await textBounded(restore,16384);
  phase='HTTP_RATE_BOUNDARY';const bucket=checked(await db.from('share_token_issuance').select('hour').eq('sharer_id',owner.id).single(),'Rate fixture read failed');checked(await db.from('share_token_issuance').update({hits:59}).eq('sharer_id',owner.id).eq('hour',bucket.hour),'Rate fixture boundary failed');await mint(ownerJar,publicMeal);const limited=await send('/api/share-attribution',{method:'POST',jar:ownerJar,body:{id:publicMeal,kind:'meal',private:false}});ok(limited.status===429,'HTTP issuance exceeded60/hour');await textBounded(limited,16384);
  phase='RETENTION_FIRST_RECEIPT';checked(await db.from('share_tokens').update({created_at:new Date(Date.now()-31*86400000).toISOString()}).eq('hash',hash(publicTag)).eq('sharer_id',owner.id),'Retention fixture update failed');const removed=checked(await db.rpc('retention_share_attribution_tokens_batch',{p_limit:10}),'Bounded retention failed');ok(Number.isInteger(removed.total)&&removed.total<=10,'Retention total exceeded its bound');first=await receipt(publicViewer);ok(first?.token_hash===hash(publicTag),'Cleanup reopened first attribution');ok((await projection(publicViewer))?.id===owner.id,'Token cleanup lost current first sharer');
  const calls=await db.from('model_calls').select('id',{count:'exact',head:true}).in('post_id',posts);ok(posts.length===3&&!calls.error&&calls.count===0,'Water fixture invoked a model');
 }catch(error){primary=Object.assign(Error('Attribution HTTP failed in fixed stage '+phase),{cause:error});}
 finally{
  main.dispose();const cleanup=abortSignals.scope([whole.signal],30000),clean=client(cleanup.signal),failures=[];
  const attempt=async(label,fn)=>{try{await fn();}catch{failures.push(Error(label));}};
  for(const entry of accounts)await attempt('Fresh Auth account cleanup failed',async()=>{const current=checked(await clean.auth.admin.getUserById(entry.id),'Fresh cleanup identity read failed');ok(current.user?.id===entry.id&&current.user.email===entry.email,'Fresh cleanup identity changed');checked(await clean.auth.admin.deleteUser(entry.id),'Fresh Auth delete failed');});
  const ids=accounts.map(entry=>entry.id);if(ids.length)for(const[table,column]of[['profiles','id'],['posts','user_id'],['share_tokens','sharer_id'],['share_token_issuance','sharer_id'],['share_attributions','new_user_id'],['share_attributions','sharer_id'],['share_follow_opt_outs','follower_id'],['share_follow_opt_outs','followee_id']])await attempt('Owned attribution cleanup readback failed: '+table,async()=>{const result=await clean.from(table).select('*',{count:'exact',head:true}).in(column,ids);ok(!result.error&&result.count===0,'Owned attribution rows remain');});
  cleanup.dispose();whole.dispose();if(primary||failures.length)throw new AggregateError([...(primary?[primary]:[]),...failures],'Attribution HTTP body/cleanup failed');
 }
});
