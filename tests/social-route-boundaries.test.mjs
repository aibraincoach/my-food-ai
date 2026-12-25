import {sharedNumbersModules} from './fixtures/shared-numbers-modules.mjs';
import * as appNames from '../src/lib/nutrition/app-name.ts';
import * as mediaTypes from '../src/lib/media/store/types.ts';
import * as audienceModule from '../src/lib/sharing/audience.ts';
import * as drinkVolume from '../src/lib/intake/drink-volume.ts';
import * as nutritionTotals from '../src/lib/nutrition/totals.ts';
import * as collectionCursor from '../src/lib/posts/collection-cursor.ts';
import * as cancellationModule from '../src/lib/cancellation.ts';
import * as mediaStore from '../src/lib/media/store/supabase-server.ts';
import * as readStore from '../src/lib/media/store/read-server.ts';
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
function load(path,{user=actor,guest=false,owner=actor,cardRows=[],profileSecret=secret,profileDefault="only_me",rpcError=null,personRows=[{handle:"fixture",avatar_url:null,display_name:null,example:false}]}={}){
 let mealVisibility='followers';
 const calls={rpc:[],writes:[],queries:[],downloads:[],told:[],auth:0};
 const db={auth:{getUser:async()=>{calls.auth++;return{data:{user:user?{id:user,is_anonymous:guest}:null}};}},rpc:async(name,args)=>{calls.rpc.push({name,args});return{data:name==='set_meal_visibility'?{id:args.p_post_id,visibility:args.p_visibility}:['read_social_cards','read_profile_cards'].includes(name)?cardRows:name==='search_social_people'?personRows:name==='request_social_follow'?'pending':true,error:rpcError};},from(table){const query={table,filters:[]};calls.queries.push(query);const chain={update(value){query.update=value;return chain;},select(){return chain;},eq(key,value){query.filters.push([key,value]);return chain;},is(){return chain;},async maybeSingle(){
  if(table==='profiles'&&query.filters.some(([key])=>key==='avatar_secret')){const mediaFilter=query.filters.find(([key])=>key==='avatar_media_id');return{data:query.filters.some(([key,value])=>key==='avatar_secret'&&value===profileSecret)&&(!mediaFilter||mediaFilter[1]===media)?{id:owner}:null,error:null};}
  const ownerFilter=query.filters.find(([key])=>key===(table==='profiles'?'id':'user_id'));
  if(ownerFilter&&ownerFilter[1]!==owner)return{data:null,error:null};
  if(query.update){calls.writes.push(query);if(table==='posts'&&query.update.visibility)mealVisibility=query.update.visibility;}return{data:{id:table==='profiles'?owner:post,...(table==='profiles'?{default_visibility:profileDefault}:{visibility:mealVisibility}),...query.update},error:null};
 }};return chain;},storage:{from:()=>({download:async path=>{calls.downloads.push(path);return{data:new Blob(['local avatar bytes']),error:null};}})}};
 const source=readFileSync(new URL('../'+path,import.meta.url),'utf8'),compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
 assert.deepEqual(compiled.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);
 const exports={};vm.runInNewContext(compiled.outputText,{exports,Response,Request,URL,Blob,require(name){if(name==='@/lib/cancellation')return cancellationModule;
  if(name==='@/lib/social/meal-statistics')return{recordServedMeals:()=>{}};if(name==='@/lib/posts/collection-cursor')return collectionCursor;
  if(name==='@/lib/media/store/supabase-server')return mediaStore;
  if(name==='@/lib/media/store/read-server')return readStore;
  if(name==='@/lib/media/store/types')return mediaTypes;
  if(name==='@/lib/social/follow-notice')return{sendFollowNotices:async(_admin,follower)=>{calls.told.push(follower);}};
  if(name==='next/server')return{NextResponse:Response,after:run=>{void run();}};if(name==='@/lib/posts/capture-failure')return{CaptureFailureError};if(name==='@/lib/posts/saved')return{savePost:async(_db,_id,userId)=>{if(userId!==owner)throw new CaptureFailureError({code:'route_6798c08ac231'});calls.writes.push({table:'saved_meals'});return{id:post};}};
  if(name==='@/lib/supabase/server')return{createClient:async()=>db};if(name==='@/lib/supabase/admin')return{createAdminClient:()=>db};
  if(name==='@/lib/social/display-name')return require('../src/lib/social/display-name.ts');
   if(name==='@/lib/social/visibility')return require('../src/lib/social/visibility.ts');
  if(name==='@/lib/social/visibility')return visibility;if(name==='@/lib/posts/feed-cursor')return cursor;
  if(name==='@/lib/posts/items')return{isUuid:value=>typeof value==='string'&&/^[a-f0-9-]{36}$/i.test(value)};
  if(name==='@/lib/profile/avatar-url')return require('../src/lib/profile/avatar-url.ts');
  if(name==='@/lib/social/read')return{
   readProfileCardPage:async(client,author,before,signedOut)=>{calls.signedOut=signedOut;const parsed=before?cursor.parseFeedCursor(before):null;const rows=(await client.rpc('read_profile_cards',{p_author_handle:author,p_before_eaten:parsed?.eaten_at??null,p_before_id:parsed?.id??null,p_limit:21})).data;return{cards:rows.slice(0,20),next:rows.length>20?cursor.encodeFeedCursor({id:rows[19].id,eaten_at:rows[19].eaten_at}):null};},
   readSocialCardPage:async(client,options={})=>{const parsed=options.before?cursor.parseFeedCursor(options.before):null;const result=await client.rpc('read_social_cards',{p_post_id:options.postId??null,p_before_eaten:parsed?.eaten_at??null,p_before_id:parsed?.id??null,p_limit:(options.limit??20)+1,...(options.authorHandle?{p_author_handle:options.authorHandle}:{})});const rows=result.data;return{cards:rows.slice(0,20),next:rows.length>20?cursor.encodeFeedCursor({id:rows[19].id,eaten_at:rows[19].eaten_at}):null};},
   readSocialCards:async(client,options={})=>{const parsed=options.before?cursor.parseFeedCursor(options.before):null;const result=await client.rpc('read_social_cards',{p_post_id:options.postId??null,p_before_eaten:parsed?.eaten_at??null,p_before_id:parsed?.id??null,p_limit:options.limit??20,...(options.authorHandle?{p_author_handle:options.authorHandle}:{})});return result.data;}};
  if(sharedNumbersModules[name])return sharedNumbersModules[name];
  throw Error('Unexpected route dependency '+name);
 }});return{api:exports,calls};
}
const request=(path,method='GET',body)=>new Request('http://localhost:3000'+path,{method,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
for(const path of ['src/app/api/social/route.ts','src/app/api/social/[id]/route.ts','src/app/api/social/follow/route.ts','src/app/api/social/settings/route.ts','src/app/api/posts/[id]/visibility/route.ts'])test('anonymous request cannot reach data or writes: '+path,async()=>{
 const h=load(path,{user:null}),method=h.api.GET?'GET':h.api.PATCH?'PATCH':'POST';const response=await h.api[method](request('/api/social',method,method==='GET'?undefined:{}),{params:Promise.resolve({id:post})});assert.equal(response.status,401);assert.equal(h.calls.rpc.length,0);assert.equal(h.calls.writes.length,0);
});
test('meal visibility write sends only the post and level to the owner-scoped RPC and maps refusal to 404',async()=>{
 const h=load('src/app/api/posts/[id]/visibility/route.ts',{user:actor,owner:other,rpcError:{code:'42501'}});const response=await h.api.PATCH(request('/api/posts/'+post+'/visibility','PATCH',{visibility:'everyone',user_id:other}),{params:Promise.resolve({id:post})});assert.equal(response.status,404);assert.equal(h.calls.writes.length,0);assert.equal(h.calls.rpc[0].name,'set_meal_visibility');assert.equal(h.calls.rpc[0].args.p_post_id,post);assert.equal(h.calls.rpc[0].args.p_visibility,'everyone');assert.deepEqual(Object.keys(h.calls.rpc[0].args),['p_post_id','p_visibility']);
});
test('valid own visibility persists and invalid levels never call the RPC',async()=>{
 const h=load('src/app/api/posts/[id]/visibility/route.ts');const ok=await h.api.PATCH(request('/x','PATCH',{visibility:'followers'}),{params:Promise.resolve({id:post})});assert.equal(ok.status,200);assert.deepEqual(await ok.json(),{id:post,visibility:'followers'});assert.equal(h.calls.rpc.length,1);assert.equal(h.calls.writes.length,0);
 assert.equal((await h.api.PATCH(request('/x','PATCH',{visibility:'private'}),{params:Promise.resolve({id:post})})).status,400);assert.equal(h.calls.rpc.length,1);
});
test('follow actions cannot supply an acting user id and reject unknown actions',async()=>{
 const h=load('src/app/api/social/follow/route.ts');assert.equal((await h.api.POST(request('/x','POST',{handle:'Mother',action:'approve',actor_id:other}))).status,200);assert.equal(h.calls.rpc[0].name,'act_social_follow');assert.deepEqual(Object.keys(h.calls.rpc[0].args).sort(),['p_action','p_handle']);
 assert.equal((await h.api.POST(request('/x','POST',{handle:'Mother',action:'accepted'}))).status,400);assert.equal(h.calls.rpc.length,1);
});
test('#2018: the approval sends what the button said, an older page keeps the plain approval, and nothing else gets through',async()=>{
 const h=load('src/app/api/social/follow/route.ts'),post=body=>h.api.POST(request('/x','POST',{handle:'Mother',...body}));
 for(const back of ['at_once','request',null]){assert.equal((await post({action:'approve',follow_back:back,actor_id:other})).status,200);const call=h.calls.rpc.at(-1);assert.equal(call.name,'approve_follow');assert.deepEqual({...call.args},{p_handle:'Mother',p_follow_back:back});}
 assert.equal((await post({action:'follow_back'})).status,200);assert.equal(h.calls.rpc.at(-1).name,'follow_back');assert.deepEqual({...h.calls.rpc.at(-1).args},{p_handle:'Mother'});
 const count=h.calls.rpc.length;for(const back of ['accepted',true,'',undefined,{}])if(back!==undefined)assert.equal((await post({action:'approve',follow_back:back})).status,400);assert.equal(h.calls.rpc.length,count);
});
test('#2018: a waiting request tells the person asked, by the verified asker; nothing else does',async()=>{
 const h=load('src/app/api/social/follow/route.ts'),post=body=>h.api.POST(request('/x','POST',{handle:'Mother',actor_id:other,...body}));
 for(const action of ['approve','decline','cancel','unfollow','remove','follow_back'])await post({action});await post({action:'approve',follow_back:'at_once'});assert.deepEqual(h.calls.told,[]);
 await post({action:'request'});assert.deepEqual(h.calls.told,[actor]);
 const failed=load('src/app/api/social/follow/route.ts',{rpcError:{code:'P0002'}});assert.equal((await failed.api.POST(request('/x','POST',{handle:'Mother',action:'request'}))).status,404);assert.deepEqual(failed.calls.told,[]);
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

test('search route accepts one-character handles, rejects blank queries and preserves limiter refusal',async()=>{
 const h=load('src/app/api/social/person/route.ts',{rpcError:{code:'PT429'}});
 assert.equal((await h.api.GET(request('/api/social/person?handle=%20'))).status,400);assert.equal(h.calls.rpc.length,0);
 assert.equal((await h.api.GET(request('/api/social/person?handle=a'))).status,429);assert.equal(h.calls.rpc.length,1);assert.equal(h.calls.rpc[0].args.p_query,'a');
 assert.equal((await h.api.GET(request('/api/social/person?handle=Ray'))).status,429);assert.equal(h.calls.rpc.length,2);assert.equal(h.calls.rpc[1].name,'search_social_people');
});

test('#1966 a guest reads a person\'s grouped meals the way a signed-out visitor does',async()=>{
 for(const [options,signedOut] of [[{user:null},true],[{guest:true},true],[{},false]]){const h=load('src/app/api/social/route.ts',options);assert.equal((await h.api.GET(request('/api/social?author=Mother'))).status,200);assert.equal(h.calls.signedOut,signedOut);}
 const page=readFileSync(new URL('../src/app/(tabs)/people/[handle]/page.tsx',import.meta.url),'utf8');assert.match(page,/readProfileCardPage\(db,person\.handle,undefined,!signedIn\)/);
});
test('signed-out author pagination uses only the profile projection with a private response',async()=>{
 const h=load('src/app/api/social/route.ts',{user:null});
 const token=cursor.encodeFeedCursor({id:post,eaten_at:'2026-01-01T00:00:00.000Z'});
 const result=await h.api.GET(request('/api/social?author=Mother&before='+encodeURIComponent(token)));
 assert.equal(result.status,200);
 assert.equal(result.headers.get('cache-control'),'private, no-store');
 // #1966: one check decides which reader fills a grouped meal.
 assert.equal(h.calls.auth,1);
 assert.deepEqual(h.calls.rpc.map(call=>call.name),['read_profile_cards']);
 assert.equal(h.calls.rpc[0].args.p_author_handle,'Mother');
 assert.equal(h.calls.rpc[0].args.p_before_id,post);
});

test('camera reads only its own default audience with no write and no cache',async()=>{
 const h=load('src/app/api/social/settings/route.ts',{profileDefault:'followers'}),r=await h.api.GET(request('/api/social/settings'));
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{default_visibility:'followers'});assert.equal(r.headers.get('Cache-Control'),'private, no-store');
 assert.deepEqual(h.calls.queries[0].filters,[['id',actor]]);assert.equal(h.calls.writes.length,0);
});

test('social settings GET degrades when meal-group profile columns are absent',async()=>{
 const source=readFileSync(new URL('../src/app/api/social/settings/route.ts',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
 const exports={};let pass=0;
 const db={auth:{getUser:async()=>({data:{user:{id:actor}}})},from(table){
  const q={table,filters:[],selectCols:''};
  return{select(cols){q.selectCols=cols;return this;},eq(k,v){q.filters.push([k,v]);return this;},
   async maybeSingle(){
    if(table==='profiles'&&q.selectCols.includes('group_suggestions_enabled')&&pass===0){pass++;return{data:null,error:{code:'42703'}};}
    return{data:{default_visibility:'only_me'},error:null};
   }};
 }};
 vm.runInNewContext(compiled.outputText,{exports,Response,require(name){if(name==='@/lib/supabase/server')return{createClient:async()=>db};if(name==='@/lib/social/visibility')return visibility;throw Error(name);}});
 const r=await exports.GET(request('/api/social/settings'));
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{default_visibility:'only_me'});
});

// Stateful VM boundary: real settings handlers and API route, with hook cells
// retained by the parent JSX key just as React retains component state by key.
test('saving a default then opening earlier meals survives the server refresh and applies exactly once',async()=>{
 const messages=JSON.parse(readFileSync(new URL('../messages/en.json',import.meta.url),'utf8')).social;
 const parent=ts.createSourceFile('profile.tsx',readFileSync(new URL('../src/app/(tabs)/profile/page.tsx',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let keyed=false,settingsCount=0;
 function inspect(n){if(ts.isJsxSelfClosingElement(n)&&n.tagName.getText(parent)==='SocialSettings'){settingsCount++;const key=n.attributes.properties.find(p=>ts.isJsxAttribute(p)&&p.name.text==='key');if(key){assert.equal(key.initializer.expression.getText(parent),'profile.default_visibility');keyed=true;}}ts.forEachChild(n,inspect);}inspect(parent);assert.equal(settingsCount,1,'real Profile renders one SocialSettings');
 const h=load('src/app/api/social/settings/route.ts'),exports={},pending=[],requests=[];let cells=[],index=0,rendering=false,again=false,lastKey,refreshes=0;
 const state=initial=>{const i=index++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return[cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;if(rendering)again=true;}];};
 const source=readFileSync(new URL('../src/components/social/SocialSettings.tsx',import.meta.url),'utf8');
 assert.match(source,/aria-checked=\{groups\.notify\}/);
 assert.match(source,/disabled=\{notifyDisabled\|\|\(notifyBlocked&&!groups\.notify\)\}/);
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(compiled,{exports,fetch:(_url,init)=>{const body=JSON.parse(init.body);requests.push(body);const result=h.api.PATCH(request('/api/social/settings','PATCH',body));pending.push(result);return result;},require(name){if(name==='@/lib/cancellation')return cancellationModule;
  if(name==='react')return{useState:state,useEffect:fn=>{fn();},useSyncExternalStore:(_s,get)=>get()};if(name==='next/navigation')return{useRouter:()=>({refresh(){refreshes++;}})};
  if(name==='next-intl')return{useTranslations:()=>((key,args={})=>Object.entries(args).reduce((s,[k,v])=>s.replaceAll('{'+k+'}',String(v)),messages[key]))};
  if(name==='react/jsx-runtime')return{Fragment:'Fragment',jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};
  if(name==='@/components/ui/Button')return{Button:'Button'};if(name==='@/components/ui/Sheet')return{Sheet:'Sheet'};if(name==='@/components/ui/Icon')return{Icon:'Icon'};if(name==='./AudienceSheet')return{default:'AudienceSheet',AudienceIcon:'AudienceIcon'};throw Error(name);
 }});
 function render(value){const key=keyed?value:'stable';if(key!==lastKey){cells=[];lastKey=key;}let tree,attempts=0;do{again=false;index=0;rendering=true;tree=exports.default({defaultVisibility:value,mealCount:12});rendering=false;assert.ok(++attempts<10,'render-phase updates converge');}while(again);return tree;}
 function find(node,predicate){if(Array.isArray(node)){for(const child of node){const found=find(child,predicate);if(found)return found;}}else if(node?.props){if(predicate(node))return node;return find(node.props.children,predicate);}return null;}
 const text=node=>Array.isArray(node)?node.map(text).join(''):node?.props?text(node.props.children):typeof node==='string'?node:'';
 const button=(tree,label,type='button')=>{const n=find(tree,n=>n.type===type&&text(n).includes(label));assert.ok(n,label);return n;};
 let tree=render('only_me');button(tree,messages.defaultVisibility).props.onClick();tree=render('only_me');find(tree,n=>n.type==='AudienceSheet'&&n.props.open).props.onSelect('followers');await Promise.all(pending);await new Promise(setImmediate);
 tree=render('only_me');button(tree,messages.changeEarlier).props.onClick();tree=render('only_me');find(tree,n=>n.type==='AudienceSheet'&&n.props.open).props.onSelect('everyone');
 // The RSC refresh arrives after the next sheet has already been opened.
 tree=render('followers');const earlier=find(tree,n=>n.type==='AudienceSheet'&&n.props.open);assert.ok(earlier,'server refresh must not close the earlier-meals sheet');assert.equal(earlier.props.value,'everyone','refresh keeps the active choice');
 button(earlier,messages.applyCount.replace('{count}','12'),'Button').props.onClick();tree=render('followers');const confirm=find(tree,n=>n.type==='Sheet'&&n.props.open);assert.ok(confirm);button(confirm,messages.changeCount.replace('{count}','12'),'Button').props.onClick();await Promise.all(pending);await new Promise(setImmediate);
 assert.equal(requests.length,2);assert.equal(refreshes,2);assert.equal(h.calls.writes.length,1);assert.equal(h.calls.writes[0].update.default_visibility,'followers');const applies=h.calls.rpc.filter(c=>c.name==='apply_my_meal_visibility');assert.equal(applies.length,1); assert.equal(applies[0].args.p_visibility,'everyone');
});

test('denied push permission still lets the owner turn group notify off',async()=>{
 const messages=JSON.parse(readFileSync(new URL('../messages/en.json',import.meta.url),'utf8')).social;
 const exports={},requests=[],effects=[];let cells=[],index=0,rendering=false,again=false;
 const state=initial=>{const i=index++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return[cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;if(rendering)again=true;}];};
 const NotificationShim={permission:'denied',requestPermission:async()=> 'denied'};
 const compiled=ts.transpileModule(readFileSync(new URL('../src/components/social/SocialSettings.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(compiled,{exports,Notification:NotificationShim,fetch:async(_url,init)=>{requests.push(JSON.parse(init.body));return Response.json({});},require(name){
  if(name==='react')return{useState:state,useEffect:fn=>effects.push(fn),useSyncExternalStore:(_s,get)=>get()};
  if(name==='next/navigation')return{useRouter:()=>({refresh(){}})};
  if(name==='next-intl')return{useTranslations:()=>((key,args={})=>Object.entries(args).reduce((s,[k,v])=>s.replaceAll('{'+k+'}',String(v)),messages[key]??key))};
  if(name==='react/jsx-runtime')return{Fragment:'Fragment',jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};
  if(name==='@/components/ui/Button')return{Button:'Button'};if(name==='@/components/ui/Sheet')return{Sheet:'Sheet'};if(name==='@/components/ui/Icon')return{Icon:'Icon'};if(name==='./AudienceSheet')return{default:'AudienceSheet',AudienceIcon:'AudienceIcon'};throw Error(name);
 }});
 function render(){let tree,attempts=0;do{again=false;index=0;rendering=true;tree=exports.default({defaultVisibility:'only_me',mealCount:0,groupSettings:{suggestions:true,notify:true}});rendering=false;assert.ok(++attempts<10);}while(again);return tree;}
 function findAll(node,predicate,out=[]){if(Array.isArray(node)){for(const child of node)findAll(child,predicate,out);}else if(node?.props){if(predicate(node))out.push(node);findAll(node.props.children,predicate,out);}return out;}
 const text=node=>Array.isArray(node)?node.map(text).join(''):node?.props?text(node.props.children):typeof node==='string'?node:'';
 const notifySwitch=findAll(render(),n=>n.type==='button'&&n.props?.role==='switch').find(n=>text(n).includes(messages.groupNotifyLabel));
 assert.ok(notifySwitch,'notify switch');
 notifySwitch.props.onClick();
 await new Promise(setImmediate);
 assert.equal(requests.length,1);
 assert.deepEqual(requests[0].value,{suggestions:true,notify:false});
});

const apiText=()=>'';
test('Meals to People and back searches the carried query once per mount without retyping',async()=>{
 const jsx={Fragment:'Fragment',jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})},translations=new Map(),fetches=[],followRequests=[];
 function mount(kind,initialQuery){
  let index=0,effects=[],cells=[];const changed=(a,b)=>!a||a.length!==b.length||a.some((v,i)=>!Object.is(v,b[i]));
  const hooks={useState(initial){const i=index++;cells[i]??={value:typeof initial==='function'?initial():initial};return[cells[i].value,value=>{cells[i].value=typeof value==='function'?value(cells[i].value):value}];},useRef(value){const i=index++;cells[i]??={current:value};return cells[i];},useCallback(fn,deps){const i=index++;if(changed(cells[i]?.deps,deps))cells[i]={value:fn,deps};return cells[i].value;},useEffect(fn,deps){const i=index++;if(changed(cells[i]?.deps,deps)){effects.push(()=>{cells[i]?.cleanup?.();cells[i]={deps,cleanup:fn()}});}}};
  const requireUI=name=>{
   if(name==='react')return hooks;if(name==='react/jsx-runtime')return jsx;
   if(name==='@/i18n/api-error-text')return{useApiFailureText:()=>apiText};
   if(name==='@/lib/search/client')return{readMealSearch:async q=>{fetches.push('/api/search?q='+encodeURIComponent(q)+'&tz=UTC');return{posts:[{id:post,caption:'Mocha fixture',eaten_at:'2026-12-05T12:00:00Z',items:[],photoUrl:null}],truncated:false};}};
   if(name==='@/lib/nutrition/totals')return nutritionTotals;
   if(name==='@/lib/nutrition/app-name')return appNames;
   if(name==='@/lib/intake/drink-volume')return drinkVolume;
   if(name==='next-intl')return{useLocale:()=> 'en',useTranslations:namespace=>{if(!translations.has(namespace))translations.set(namespace,key=>namespace+'.'+key);return translations.get(namespace)}};
   if(name==='next/navigation')return{useRouter:()=>({push(){}})};
   if(name==='@/lib/theme/tokens')return{tokens:{spacing:{'icon-small':16,grid:4}}};
   if(name==='@/lib/social/display-name')return require('../src/lib/social/display-name.ts');
   if(name==='@/lib/auth/fetch-as')return{fetchAs:(_person,...request)=>send(...request)};if(name==='@/lib/auth/use-drawn-for')return{useDrawnFor:()=>({current:'viewer'})};
   if(name==='@/lib/social/follow-name')return require('../src/lib/social/follow-name.ts');
   if(name==='@/lib/social/visibility')return require('../src/lib/social/visibility.ts');
   if(name==='@/lib/auth/handle')return{HANDLE_MAX_LENGTH:80};if(name==='@/lib/posts/summary-line')return{summaryLine:()=> 'meal summary'};
   if(name==='@/i18n/format')return{formatDate:()=> 'date',formatEnergy:String,formatNutrient:String,formatPortion:String};
   if(name==='@/components/ui/Icon')return{Icon:'Icon'};if(name==='@/components/ui/Button')return{Button:'button'};if(name==='@/components/UndoToast')return{default:'toast'};if(name==='@/components/ui/ActionButton')return{ActionButton:'button'};
   if(name==='./LiveNutritionCard')return{default:'LiveNutritionCard'};
   if(name==='./SearchTabs'||name==='@/components/social/SearchTabs')return{default:'SearchTabs'};
   if(name==='./ExampleMark')return{default:'ExampleMark'};
   if(name==='next/link')return{default:'Link'};if(name.startsWith('@/components/'))return{default:name};throw Error(name);
  };
  const send=async url=>{if(String(url)==='/api/social/follow'){followRequests.push(String(url));return Response.json({result:'pending'},{status:followRequests.length===1?500:200});}fetches.push(String(url));return Response.json(kind==='people'?{people:[{handle:'mother_fixture',avatar_url:null}]}:{posts:[{id:post,caption:'Mocha fixture',eaten_at:'2026-12-05T12:00:00Z',items:[],photoUrl:null}],truncated:false});};
  const exports={},source=readFileSync(new URL('../src/components/'+(kind==='people'?'social/PeopleSearch':'SearchBox')+'.tsx',import.meta.url),'utf8');
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,require:requireUI,URLSearchParams,AbortController,queueMicrotask,window:{location:{search:'?q=mo'},addEventListener(){},removeEventListener(){}},fetch:send});
  return{render(){index=0;effects=[];const tree=exports.default({initialQuery,ownHandle:'viewer',connections:[]});for(const effect of effects)effect();return tree;},unmount(){for(const cell of cells)cell?.cleanup?.();}};
 }
 const find=(node,predicate)=>{if(Array.isArray(node)){for(const child of node){const found=find(child,predicate);if(found)return found;}}else if(node?.props){if(predicate(node))return node;return find(node.props.children,predicate);}return null;};
 const text=node=>Array.isArray(node)?node.map(text).join(''):node?.props?text(node.props.children):typeof node==='string'?node:'';
 const tabsExports={};vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/social/SearchTabs.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports:tabsExports,require:name=>name==='@/lib/cancellation'?cancellationModule:name==='react/jsx-runtime'?jsx:name==='next/link'?{default:'Link'}:{useTranslations:()=>key=>key}});
 let query='mo';for(const kind of ['meals','people','meals']){const app=mount(kind,query);app.render();await new Promise(setImmediate);const tree=app.render();await new Promise(setImmediate);
  assert.ok(text(tree).includes(kind==='people'?'mother_fixture':'Mocha fixture'),kind+' results load from carried q');
  const tab=find(tree,n=>n.type==='SearchTabs');assert.equal(tab.props.query,'mo');const nav=tabsExports.default(tab.props),target=kind==='meals'?'people':'meals',link=find(nav,n=>n.type==='Link'&&new URL(n.props.href,'http://localhost').searchParams.get('tab')===target);query=new URL(link.props.href,'http://localhost').searchParams.get('q');app.unmount();
 }
 assert.equal(fetches.length,3,'one request per mount, no rerender request');assert.equal(new URL(fetches[0],'http://localhost').searchParams.get('q'),'mo');assert.equal(new URL(fetches[1],'http://localhost').searchParams.get('handle'),'mo');assert.equal(new URL(fetches[2],'http://localhost').searchParams.get('q'),'mo');
 for(const kind of ['meals','people']){const empty=mount(kind,'');empty.render();await new Promise(setImmediate);empty.unmount();}assert.equal(fetches.length,3,'blank tabs do not search');
 const single=mount('people','R');single.render();await new Promise(setImmediate);single.render();await new Promise(setImmediate);single.unmount();assert.equal(fetches.length,4,'one-character carried query searches once');assert.equal(new URL(fetches[3],'http://localhost').searchParams.get('handle'),'R');
 const retry=mount('people','mo');retry.render();await new Promise(setImmediate);let tree=retry.render();
 await find(tree,n=>n.type==='button'&&text(n)==='social.actions.request').props.onClick();tree=retry.render();assert.ok(find(tree,n=>n.props.role==='alert'&&n.props.text==='social.followFailed'),'failed follow is visible');
 await find(tree,n=>n.type==='button'&&text(n)==='social.actions.request').props.onClick();tree=retry.render();assert.equal(find(tree,n=>n.props.role==='alert'),null,'successful follow retry clears the old failure');assert.ok(text(tree).includes('social.requested'));assert.equal(followRequests.length,2);retry.unmount();
});

test('per-meal audience survives refresh and clears a failed-save notice on close and reopen',async()=>{
 const messages=JSON.parse(readFileSync(new URL('../messages/en.json',import.meta.url),'utf8')).social,parent=ts.createSourceFile('PostDetail.tsx',readFileSync(new URL('../src/components/PostDetail.tsx',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let keyed=false,count=0;
 function inspect(n){if(ts.isJsxSelfClosingElement(n)&&n.tagName.getText(parent)==='MealVisibilityControl'){count++;const key=n.attributes.properties.find(p=>ts.isJsxAttribute(p)&&p.name.text==='key');const visibilityReference=n=>ts.isIdentifier(n)&&n.text==='visibility'||ts.forEachChild(n,visibilityReference);keyed=!!key&&!!visibilityReference(key.initializer.expression);}ts.forEachChild(n,inspect);}inspect(parent);assert.equal(count,1);
 const h=load('src/app/api/posts/[id]/visibility/route.ts'),exports={},pending=[];let rejectSave=false,cells=[],index=0,rendering=false,again=false,lastKey,refreshes=0;
 const state=initial=>{const i=index++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return[cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;if(rendering)again=true}];};
 const source=readFileSync(new URL('../src/components/social/MealVisibilityControl.tsx',import.meta.url),'utf8');vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,fetch:(_url,init={})=>{if(rejectSave&&init.method==='PATCH'){rejectSave=false;return Promise.resolve(new Response('',{status:500}));}const p=init.method==='PATCH'?h.api.PATCH(request('/api/posts/'+post+'/visibility','PATCH',JSON.parse(init.body)),{params:Promise.resolve({id:post})}):h.api.GET(request('/api/posts/'+post+'/visibility'),{params:Promise.resolve({id:post})});pending.push(p);return p},require(name){if(name==='@/lib/sharing/audience')return audienceModule;if(name==='@/lib/cancellation')return cancellationModule;if(name==='react')return{useState:state,useRef:value=>state({current:value})[0],useEffect(){},useSyncExternalStore:()=>true};if(name==='next/navigation')return{useRouter:()=>({refresh(){refreshes++}})};if(name==='next-intl')return{useTranslations:namespace=>key=>namespace==='post.share'?JSON.parse(readFileSync(new URL('../messages/en.json',import.meta.url),'utf8')).post.share[key]:messages[key]};if(name==='react/jsx-runtime')return{Fragment:'Fragment',jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};if(name==='./AudienceSheet')return{default:'AudienceSheet',AudienceIcon:'AudienceIcon'};if(name==='@/components/ui/Icon')return{Icon:'Icon'};throw Error(name)}});
 function render(visibility){const key=keyed?post+visibility:post;if(key!==lastKey){cells=[];lastKey=key}let tree,attempts=0;do{again=false;index=0;rendering=true;tree=exports.default({postId:post,visibility});rendering=false;assert.ok(++attempts<10)}while(again);return tree}
 const find=(node,predicate)=>{if(Array.isArray(node)){for(const child of node){const found=find(child,predicate);if(found)return found}}else if(node?.props){if(predicate(node))return node;return find(node.props.children,predicate)}return null};
 let tree=render('followers');find(tree,n=>n.type==='button').props.onClick();await Promise.all(pending);await new Promise(setImmediate);tree=render('followers');find(tree,n=>n.type==='AudienceSheet').props.onSelect('only_me');await Promise.all(pending);await new Promise(setImmediate);
 tree=render('followers');find(tree,n=>n.type==='button').props.onClick();await Promise.all(pending);await new Promise(setImmediate);tree=render('only_me');const sheet=find(tree,n=>n.type==='AudienceSheet');assert.equal(sheet.props.open,true,'late visibility refresh must not close a reopened audience sheet');assert.equal(sheet.props.value,'only_me');assert.equal(h.calls.writes.length,0);assert.equal(h.calls.rpc.filter(c=>c.name==='set_meal_visibility').length,1);assert.equal(h.calls.rpc.find(c=>c.name==='set_meal_visibility').args.p_visibility,'only_me');assert.equal(refreshes,1);
 rejectSave=true;sheet.props.onSelect('followers');await new Promise(setImmediate);tree=render('only_me');assert.ok(find(tree,n=>n.props.role==='alert'),'failed save remains visible while sheet is open');find(tree,n=>n.type==='AudienceSheet').props.onClose();tree=render('only_me');assert.equal(find(tree,n=>n.props.role==='alert'),null,'closing clears the failed-save notice');find(tree,n=>n.type==='button').props.onClick();await Promise.all(pending);await new Promise(setImmediate);tree=render('only_me');assert.equal(find(tree,n=>n.type==='AudienceSheet').props.open,true);assert.equal(find(tree,n=>n.props.role==='alert'),null,'reopening starts without a stale failure');assert.equal(h.calls.rpc.filter(c=>c.name==='set_meal_visibility').length,1);assert.equal(refreshes,1);
});

test('name search keeps the query and emits only the authorized identity fields',async()=>{
 for(const query of ['Tan','太郎']){
  const row={handle:'fixture',avatar_url:null,display_name:query,example:false,user_id:'must-not-escape'},h=load('src/app/api/social/person/route.ts',{personRows:[row]});
  const response=await h.api.GET(request('/api/social/person?handle='+encodeURIComponent(query)));
  assert.equal(response.status,200);assert.equal(h.calls.rpc[0].args.p_query,query);assert.deepEqual(await response.json(),{people:[{handle:'fixture',avatar_url:null,display_name:query,example:false}]});
 }
 const oldSchema=load('src/app/api/social/person/route.ts',{personRows:[{handle:'fixture',avatar_url:null}]});
 assert.equal((await oldSchema.api.GET(request('/api/social/person?handle=Tan'))).status,503,'migration must not silently degrade name search');
 // Round 49: a row without the example flag (pre-0167) fails closed; an example row passes it through.
 const noExample=load('src/app/api/social/person/route.ts',{personRows:[{handle:'fixture',avatar_url:null,display_name:null}]});
 assert.equal((await noExample.api.GET(request('/api/social/person?handle=Tan'))).status,503);
 const example=load('src/app/api/social/person/route.ts',{personRows:[{handle:'sora.eats',avatar_url:null,display_name:null,example:true}]});
 assert.deepEqual(await (await example.api.GET(request('/api/social/person?handle=sora'))).json(),{people:[{handle:'sora.eats',avatar_url:null,display_name:null,example:true}]});
});
