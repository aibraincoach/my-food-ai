// Unit-level route boundaries. The real two-account DB/browser proof is separate.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const visibility=require('../src/lib/social/visibility.ts'),cursor=require('../src/lib/posts/feed-cursor.ts'),{CaptureFailureError}=require('../src/lib/posts/capture-failure.ts');
const actor='14660000-0000-4000-8000-000000000001',other='14660000-0000-4000-8000-000000000002',post='14660000-0000-4000-8000-000000000003',media='14660000-0000-4000-8000-000000000004',secret='a'.repeat(32);
function load(path,{user=actor,owner=actor,cardRows=[],profileSecret=secret,profileDefault="only_me",rpcError=null,personRows=[{handle:"fixture",avatar_url:null}]}={}){
 const calls={rpc:[],writes:[],queries:[],downloads:[],auth:0};
 const db={auth:{getUser:async()=>{calls.auth++;return{data:{user:user?{id:user}:null}};}},rpc:async(name,args)=>{calls.rpc.push({name,args});return{data:name==='read_social_cards'?cardRows:name==='search_social_people'?personRows:name==='request_social_follow'?'pending':true,error:rpcError};},from(table){const query={table,filters:[]};calls.queries.push(query);const chain={update(value){query.update=value;return chain;},select(){return chain;},eq(key,value){query.filters.push([key,value]);return chain;},is(){return chain;},async maybeSingle(){
  if(table==='profiles'&&query.filters.some(([key])=>key==='avatar_secret')){const mediaFilter=query.filters.find(([key])=>key==='avatar_media_id');return{data:query.filters.some(([key,value])=>key==='avatar_secret'&&value===profileSecret)&&(!mediaFilter||mediaFilter[1]===media)?{id:owner}:null,error:null};}
  const ownerFilter=query.filters.find(([key])=>key===(table==='profiles'?'id':'user_id'));
  if(ownerFilter&&ownerFilter[1]!==owner)return{data:null,error:null};
  if(query.update)calls.writes.push(query);return{data:{id:table==='profiles'?owner:post,...(table==='profiles'?{default_visibility:profileDefault}:{}),...query.update},error:null};
 }};return chain;},storage:{from:()=>({download:async path=>{calls.downloads.push(path);return{data:new Blob(['local avatar bytes']),error:null};}})}};
 const source=readFileSync(new URL('../'+path,import.meta.url),'utf8'),compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
 assert.deepEqual(compiled.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);
 const exports={};vm.runInNewContext(compiled.outputText,{exports,Response,Request,URL,Blob,require(name){
  if(name==='next/server')return{NextResponse:Response};if(name==='@/lib/posts/capture-failure')return{CaptureFailureError};if(name==='@/lib/posts/saved')return{savePost:async(_db,_id,userId)=>{if(userId!==owner)throw new CaptureFailureError({code:'route_6798c08ac231'});calls.writes.push({table:'saved_meals'});return{id:post};}};
  if(name==='@/lib/supabase/server')return{createClient:async()=>db};if(name==='@/lib/supabase/admin')return{createAdminClient:()=>db};
  if(name==='@/lib/social/visibility')return visibility;if(name==='@/lib/posts/feed-cursor')return cursor;
  if(name==='@/lib/posts/items')return{isUuid:value=>typeof value==='string'&&/^[a-f0-9-]{36}$/i.test(value)};
  if(name==='@/lib/profile/avatar-url')return require('../src/lib/profile/avatar-url.ts');
  if(name==='@/lib/social/read')return{readSocialCards:async(client,options={})=>{const parsed=options.before?cursor.parseFeedCursor(options.before):null;const result=await client.rpc('read_social_cards',{p_post_id:options.postId??null,p_before_eaten:parsed?.eaten_at??null,p_before_id:parsed?.id??null,p_limit:options.limit??20,...(options.authorHandle?{p_author_handle:options.authorHandle}:{})});return result.data;}};
  throw Error('Unexpected route dependency '+name);
 }});return{api:exports,calls};
}
const request=(path,method='GET',body)=>new Request('http://localhost:3000'+path,{method,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
for(const path of ['src/app/api/social/route.ts','src/app/api/social/[id]/route.ts','src/app/api/social/follow/route.ts','src/app/api/social/settings/route.ts','src/app/api/posts/[id]/visibility/route.ts'])test('anonymous request cannot reach data or writes: '+path,async()=>{
 const h=load(path,{user:null}),method=h.api.GET?'GET':h.api.PATCH?'PATCH':'POST';const response=await h.api[method](request('/api/social',method,method==='GET'?undefined:{}),{params:Promise.resolve({id:post})});assert.equal(response.status,401);assert.equal(h.calls.rpc.length,0);assert.equal(h.calls.writes.length,0);
});
test('meal visibility write binds the verified owner and refuses another owner post',async()=>{
 const h=load('src/app/api/posts/[id]/visibility/route.ts',{user:actor,owner:other});const response=await h.api.PATCH(request('/api/posts/'+post+'/visibility','PATCH',{visibility:'everyone',user_id:other}),{params:Promise.resolve({id:post})});assert.equal(response.status,404);assert.equal(h.calls.writes.length,0);assert.ok(h.calls.queries[0].filters.some(([key,value])=>key==='user_id'&&value===actor));
});
test('valid own visibility persists and invalid levels never write',async()=>{
 const h=load('src/app/api/posts/[id]/visibility/route.ts');assert.equal((await h.api.PATCH(request('/x','PATCH',{visibility:'followers'}),{params:Promise.resolve({id:post})})).status,200);assert.equal(h.calls.writes.length,1);
 assert.equal((await h.api.PATCH(request('/x','PATCH',{visibility:'private'}),{params:Promise.resolve({id:post})})).status,400);assert.equal(h.calls.writes.length,1);
});
test('follow actions cannot supply an acting user id and reject unknown actions',async()=>{
 const h=load('src/app/api/social/follow/route.ts');assert.equal((await h.api.POST(request('/x','POST',{handle:'Mother',action:'approve',actor_id:other}))).status,200);assert.equal(h.calls.rpc[0].name,'act_social_follow');assert.deepEqual(Object.keys(h.calls.rpc[0].args).sort(),['p_action','p_handle']);
 assert.equal((await h.api.POST(request('/x','POST',{handle:'Mother',action:'accepted'}))).status,400);assert.equal(h.calls.rpc.length,1);
});
test('settings bind direct updates to the verified profile and bulk changes to auth.uid RPC',async()=>{
 const h=load('src/app/api/social/settings/route.ts');assert.equal((await h.api.PATCH(request('/x','PATCH',{setting:'default_visibility',value:'only_me',apply_earlier:false,user_id:other}))).status,200);assert.ok(h.calls.writes[0].filters.some(([key,value])=>key==='id'&&value===actor));
 assert.equal((await h.api.PATCH(request('/x','PATCH',{setting:'default_visibility',value:'followers',apply_earlier:true,user_id:other}))).status,200);assert.equal(h.calls.rpc[0].name,'apply_my_meal_visibility');assert.deepEqual(Object.keys(h.calls.rpc[0].args),['p_visibility']);
});
test('shared list rejects malformed cursors before the projection read',async()=>{
 const h=load('src/app/api/social/route.ts');assert.equal((await h.api.GET(request('/api/social?before=invalid'))).status,400);assert.equal(h.calls.rpc.length,0);
});
test('shared detail uses the same projection and returns404 for an inaccessible meal',async()=>{
 const h=load('src/app/api/social/[id]/route.ts');assert.equal((await h.api.GET(request('/x'),{params:Promise.resolve({id:post})})).status,404);assert.equal(h.calls.rpc[0].name,'read_social_cards');assert.equal(h.calls.rpc[0].args.p_post_id,post);assert.equal(h.calls.queries.length,0);
});
test('public avatar needs the current media/secret pair and never returns account identity or a path',async()=>{
 const h=load('src/app/a/[file]/route.ts');const missing=await h.api.GET(request('/a/'+media+'_'+'b'.repeat(32)+'.webp'),{params:Promise.resolve({file:media+'_'+'b'.repeat(32)+'.webp'})});assert.equal(missing.status,404);assert.equal(h.calls.downloads.length,0);
 const wrongMedia=await h.api.GET(request('/a/'+other+'_'+secret+'.webp'),{params:Promise.resolve({file:other+'_'+secret+'.webp'})});assert.equal(wrongMedia.status,404);assert.equal(h.calls.downloads.length,0);
 const found=await h.api.GET(request('/a/'+media+'_'+secret+'.webp'),{params:Promise.resolve({file:media+'_'+secret+'.webp'})});assert.equal(found.status,200);assert.equal(found.headers.get('Content-Type'),'image/webp');assert.equal(await found.text(),'local avatar bytes');assert.equal(h.calls.auth,0);assert.equal(h.calls.downloads[0],actor+'/avatar/'+media+'/256.webp');
});

test('saving another owner meal maps the existing not-found refusal to HTTP404',async()=>{
 const h=load('src/app/api/saved/route.ts',{owner:other});const r=await h.api.POST(request('/api/saved','POST',{post_id:post}));assert.equal(r.status,404);assert.equal(h.calls.writes.length,0);
});

test('social lookup accepts the same 80-character handle as signup and refuses81',async()=>{
 const h=load('src/app/api/social/person/route.ts');
 assert.equal((await h.api.GET(request('/api/social/person?handle='+ 'a'.repeat(80)))).status,200);
 assert.equal(h.calls.rpc[0].args.p_query.length,80);
 assert.equal((await h.api.GET(request('/api/social/person?handle='+ 'a'.repeat(81)))).status,400);
 assert.equal(h.calls.rpc.length,1);
 const empty=load('src/app/api/social/person/route.ts',{personRows:[]});const response=await empty.api.GET(request('/api/social/person?handle=RAY'));assert.equal(response.status,200);assert.deepEqual(await response.json(),{people:[]});
});

test('search route rejects short queries and maps actual limiter refusal to429 without another read',async()=>{
 const h=load('src/app/api/social/person/route.ts',{rpcError:{code:'PT429'}});
 assert.equal((await h.api.GET(request('/api/social/person?handle=a'))).status,400);assert.equal(h.calls.rpc.length,0);
 assert.equal((await h.api.GET(request('/api/social/person?handle=Ray'))).status,429);assert.equal(h.calls.rpc.length,1);assert.equal(h.calls.rpc[0].name,'search_social_people');
});

test('author handle filtering reaches the common projection before pagination',async()=>{
 const h=load('src/app/api/social/route.ts');
 assert.equal((await h.api.GET(request('/api/social?author=Mother'))).status,200);
 assert.equal(h.calls.rpc[0].args.p_author_handle,'Mother');
});

test('camera reads only its own default audience with no write and no cache',async()=>{
 const h=load('src/app/api/social/settings/route.ts',{profileDefault:'followers'}),r=await h.api.GET(request('/api/social/settings'));
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{default_visibility:'followers'});assert.equal(r.headers.get('Cache-Control'),'private, no-store');
 assert.deepEqual(h.calls.queries[0].filters,[['id',actor]]);assert.equal(h.calls.writes.length,0);
});
