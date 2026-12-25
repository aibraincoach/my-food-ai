// Local built application + disposable DB only. A photo or comment that arrives with someone else's sign-in is refused.
import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {signInAsTestUser,signInTestClient} from '../scripts/lib/session.mjs';
const app=process.env.APP_URL;for(const address of [app,process.env.NEXT_PUBLIC_SUPABASE_URL])assert.ok(['localhost','127.0.0.1'].includes(new URL(address).hostname));
const admin=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}});
const checked=result=>{assert.ifError(result.error);return result.data;};
const a=(await signInTestClient(1)).user.id,b=(await signInTestClient(2)).user.id,cookieA=await signInAsTestUser(1),cookieB=await signInAsTestUser(2);
const send=async(path,method,cookie,body,origin={origin:app})=>{const response=await fetch(app+path,{method,headers:{cookie,'Content-Type':'application/json',...origin},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});return{status:response.status,body:await response.json().catch(()=>null)};};
const meal=id=>({operation_id:id,capture_intent:'photo',caption:'',location:null,eaten_at:new Date().toISOString(),time_zone:'UTC',audience:'only_me',shots:[{position:0,width:10,height:10,phash:'0'}]});
const draft=async id=>checked(await admin.from('post_upload_drafts').select('user_id').eq('id',id).maybeSingle());
const refused=(result,what)=>{assert.equal(result.status,403,what);assert.equal(result.body.message_code,'route_0b8ac49fa994',what);};

test("A's photo with B's sign-in is refused at every step, leaves nothing under B, and A can still send it",async()=>{
 const id=randomUUID();
 try{
  refused(await send('/api/posts','POST',cookieB,{...meal(id),owner_id:a}),'start');assert.equal(await draft(id),null);
  const mine=await send('/api/posts','POST',cookieA,{...meal(id),owner_id:a});assert.equal(mine.status,200,JSON.stringify(mine.body));assert.equal((await draft(id)).user_id,a);
  assert.ok(mine.body.uploads[0].originalPath.startsWith(a+'/'));
  refused(await send('/api/posts','PUT',cookieB,{postId:id,owner_id:a}),'finish');assert.equal((await draft(id)).user_id,a);
  refused(await send('/api/media/sign-upload','POST',cookieB,{staged:true,owner_id:a}),'pack, label and added photo');
  refused(await send('/api/label/read','POST',cookieB,{photo_path:`${a}/${randomUUID()}/0.jpg`,owner_id:a}),'label reading');
  const signed=await send('/api/media/sign-upload','POST',cookieA,{staged:true,owner_id:a});assert.equal(signed.status,200);assert.ok(signed.body.uploads[0].originalPath.startsWith(a+'/'));
 }finally{await admin.from('post_upload_drafts').delete().eq('id',id);}
});
test("A's typed meal, added photo, food and drink with B's sign-in are refused; nothing appears under B",async()=>{
 const count=async()=>checked(await admin.from('posts').select('id').eq('user_id',b)).length,was=await count(),typed=randomUUID(),id=randomUUID();
 const text={...meal(typed),capture_intent:'text',caption:'Toast of A',shots:[]};
 checked(await admin.from('posts').insert({id,user_id:a,caption:'Added photo owner fixture',visibility:'everyone',eaten_at:new Date().toISOString(),status:'ready',analysis_initialized_at:new Date().toISOString()}));
 try{
  refused(await send('/api/posts','POST',cookieB,{...text,owner_id:a}),'typed meal');
  for(const owner of [a,b])assert.equal((await send(`/api/posts/${id}/media`,'POST',cookieB,{photo:{path:`${owner}/${randomUUID()}/0.jpg`,width:10,height:10},not_eaten:false})).status,404,'added photo');
  assert.equal((await send('/api/posts/food','POST',cookieB,{operation_id:randomUUID(),owner_id:a,fdc_id:1,eaten_at:new Date().toISOString(),time_zone:'UTC'})).status,404,'food');
  assert.equal((await send('/api/intake/post','POST',cookieB,{operation_id:randomUUID(),owner_id:a,kind:'water',eaten_at:new Date().toISOString(),time_zone:'UTC'})).status,404,'drink');
  assert.equal(await count(),was);
  const own=await send('/api/posts','POST',cookieA,{...text,owner_id:a});assert.equal(own.status,200,JSON.stringify(own.body));
  assert.equal(checked(await admin.from('posts').select('user_id').eq('id',typed).single()).user_id,a);
 }finally{await admin.from('posts').delete().in('id',[id,typed]);await admin.from('post_upload_drafts').delete().eq('id',typed);}
});
test('a page from before this rule names nobody and still saves its meal',async()=>{
 const id=randomUUID();try{const old=await send('/api/posts','POST',cookieB,meal(id));assert.equal(old.status,200,JSON.stringify(old.body));assert.equal((await draft(id)).user_id,b);}
 finally{await admin.from('post_upload_drafts').delete().eq('id',id);}
});
test("A's comment is never published as B",async()=>{
 const id=randomUUID(),path=`/api/social/${id}/replies`;const replies=async()=>checked(await admin.from('post_replies').select('user_id').eq('post_id',id)).map(row=>row.user_id);
 checked(await admin.from('posts').insert({id,user_id:b,caption:'Comment owner fixture',visibility:'everyone',eaten_at:new Date().toISOString(),status:'ready',analysis_initialized_at:new Date().toISOString()}));
 // Comments also refuse an unknown site with 403, and the test address is one. No origin: only the owner decides here.
 try{
  assert.equal((await send(path,'POST',cookieB,{body:'words of A',owner_id:a},{})).status,403);assert.deepEqual(await replies(),[]);
  const own=await send(path,'POST',cookieA,{body:'words of A',owner_id:a},{});assert.equal(own.status,201,JSON.stringify(own.body));assert.deepEqual(await replies(),[a]);
 }finally{await admin.from('posts').delete().eq('id',id);}
});
