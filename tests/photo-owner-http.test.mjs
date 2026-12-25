// Local built application + disposable DB only. A request that names one person and arrives with another's sign-in writes nothing.
import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {readFile} from 'node:fs/promises';
import {createClient} from '@supabase/supabase-js';
import {signInAsTestUser,signInTestClient} from '../scripts/lib/session.mjs';
const app=process.env.APP_URL;for(const address of [app,process.env.NEXT_PUBLIC_SUPABASE_URL])assert.ok(['localhost','127.0.0.1'].includes(new URL(address).hostname));
const admin=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}});
const checked=result=>{assert.ifError(result.error);return result.data;};
const a=(await signInTestClient(1)).user.id,b=(await signInTestClient(2)).user.id,cookieA=await signInAsTestUser(1),cookieB=await signInAsTestUser(2);
// No Origin header: some routes refuse an unknown site, and the test address is one. Here only the person decides.
const send=async(path,method,cookie,person,body)=>{const form=body instanceof FormData;const response=await fetch(app+path,{method,headers:{cookie,...(form?{}:{'Content-Type':'application/json'}),...(person?{'x-signed-in-as':person}:{})},body:form?body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000)});return{status:response.status,body:await response.json().catch(()=>null)};};
const now=()=>new Date().toISOString();
const meal=(id,more={})=>({operation_id:id,capture_intent:'photo',caption:'',location:null,eaten_at:now(),time_zone:'UTC',audience:'only_me',shots:[{position:0,width:10,height:10,phash:'0'}],...more});
const typed=id=>meal(id,{capture_intent:'text',caption:'Toast of A',shots:[]});
const draft=async id=>checked(await admin.from('post_upload_drafts').select('user_id').eq('id',id).maybeSingle());
const post=async(id,owner)=>checked(await admin.from('posts').insert({id,user_id:owner,caption:'Person fixture',visibility:'everyone',eaten_at:now(),status:'ready',analysis_initialized_at:now()}));
// Everything B has that one of these requests could change, and the hourly counts they would spend.
const kept=async()=>{const rows={};for(const table of ['posts','post_upload_drafts','post_replies','post_likes','meds_vitamins','barcode_corrections','user_call_hits'])rows[table]=checked(await admin.from(table).select('*').eq('user_id',b)).map(row=>JSON.stringify(row)).sort();rows.profile=checked(await admin.from('profiles').select('*').eq('id',b).single());return rows;};

test("nothing A sends with B's sign-in is written, for every kind of request",async()=>{
 const mine=randomUUID(),theirs=randomUUID();await post(mine,a);await post(theirs,b);
 const photo=new Blob([await readFile(new URL('./fixtures/storage-photo.jpg',import.meta.url))],{type:'image/jpeg'}),avatar=new FormData(),voice=new FormData();
 avatar.set('photo',photo,'a.jpg');voice.set('audio',new Blob([new Uint8Array(4000)],{type:'audio/wav'}),'a.wav');voice.set('draftId',randomUUID());
 const eaten={eaten_at:now(),time_zone:'UTC'},per_100={calories:1,protein_g:1,carbs_g:1,fat_g:1,fibre_g:null,sugar_g:null,sodium_mg:null};
 try{
  const before=await kept();
  for(const [what,path,method,body] of [
   ['photo','/api/posts','POST',meal(randomUUID())],['typed meal','/api/posts','POST',typed(randomUUID())],['finish','/api/posts','PUT',{postId:randomUUID()}],
   ['photo upload','/api/media/sign-upload','POST',{staged:true}],['label photo','/api/label/read','POST',{photo_path:`${b}/${randomUUID()}/0.jpg`}],
   ['added photo',`/api/posts/${theirs}/media`,'POST',{photo:{path:`${b}/${randomUUID()}/0.jpg`,width:10,height:10},not_eaten:false}],
   ['food','/api/posts/food','POST',{operation_id:randomUUID(),fdc_id:1,...eaten}],['drink','/api/intake/post','POST',{operation_id:randomUUID(),kind:'water',...eaten}],
   ['comment',`/api/social/${mine}/replies`,'POST',{body:'words of A'}],['like',`/api/social/${mine}/like`,'PUT'],
   ['health entry','/api/meds-vitamins','POST',{name:'Vitamin of A',amount:1,unit:'mg',taken_at:now()}],
   ['profile picture','/api/profile/avatar','POST',avatar],['profile picture removal','/api/profile/avatar','DELETE'],
   ['barcode correction','/api/barcode/4006381333931/correction','PUT',{name:'Pack of A',pack_amount:null,pack_unit:'g',serving_amount:null,serving_unit:'g',per_100}],
   ['voice','/api/transcribe','POST',voice],
  ])assert.equal((await send(path,method,cookieB,a,body)).status,401,what);
  assert.deepEqual(await kept(),before,'B has exactly what B had');
 }finally{await admin.from('posts').delete().in('id',[mine,theirs]);}
});
test('A still sends each of them as A',async()=>{
 const id=randomUUID(),text=randomUUID(),public_=randomUUID();await post(public_,b);let entry;
 try{
  const started=await send('/api/posts','POST',cookieA,a,meal(id));assert.equal(started.status,200,JSON.stringify(started.body));assert.equal((await draft(id)).user_id,a);assert.ok(started.body.uploads[0].originalPath.startsWith(a+'/'));
  assert.equal((await send('/api/posts','POST',cookieA,a,typed(text))).status,200);assert.equal(checked(await admin.from('posts').select('user_id').eq('id',text).single()).user_id,a);
  assert.equal((await send(`/api/social/${public_}/replies`,'POST',cookieA,a,{body:'words of A'})).status,201);
  assert.equal((await send(`/api/social/${public_}/like`,'PUT',cookieA,a)).status,200);
  const saved=await send('/api/meds-vitamins','POST',cookieA,a,{name:'Vitamin of A',amount:1,unit:'mg',taken_at:now()});assert.ok(saved.status<300,JSON.stringify(saved.body));entry=saved.body.entry.id;
  assert.deepEqual([...new Set(checked(await admin.from('post_replies').select('user_id').eq('post_id',public_)).map(row=>row.user_id))],[a]);
 }finally{await admin.from('posts').delete().in('id',[text,public_]);await admin.from('post_upload_drafts').delete().in('id',[id,text]);if(entry)await admin.from('meds_vitamins').delete().eq('id',entry);}
});
test('a page from before this rule names nobody and still saves its meal',async()=>{
 const id=randomUUID();try{const old=await send('/api/posts','POST',cookieB,null,meal(id));assert.equal(old.status,200,JSON.stringify(old.body));assert.equal((await draft(id)).user_id,b);}
 finally{await admin.from('post_upload_drafts').delete().eq('id',id);}
});
