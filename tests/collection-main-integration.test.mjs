import {sharedNumbersModules} from './fixtures/shared-numbers-modules.mjs';
import * as cancellationModule from '../src/lib/cancellation.ts';
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFileSync} from 'node:fs';
import {CaptureFailureError} from '../src/lib/posts/capture-failure.ts';
function load(file,deps){const exports={},source=readFileSync(new URL('../'+file,import.meta.url),'utf8'),parsed=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,file.endsWith('tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS);assert.equal(parsed.parseDiagnostics.length,0);vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,{exports,URL,require(name){if(sharedNumbersModules[name])return sharedNumbersModules[name];assert.ok(name in deps,name);return deps[name];}});return exports;}
function all(node){return Array.isArray(node)?node.flatMap(all):node?.props?[node,...all(node.props.children)]:[];}
function mealGrid(){const jsx=(type,props)=>({type,props});return load('src/components/MealGrid.tsx',{'react/jsx-runtime':{jsx,jsxs:jsx},'next-intl':{useTranslations:()=>key=>key},'next/link':{default:'link'},'@/components/social/AudienceSheet':{AudienceIcon:'audience'},'@/components/ProfileNutritionTile':{default:'nutrition'}}).default;}
const post={id:'meal',caption:'Caption unchanged',status:'ready',eaten_at:'2026-12-01T12:00:00Z',created_at:'2026-12-01T11:00:00Z',photoUrl:'/api/media/feed/owner/meal/photo/sharp-v2-1080.webp',items:[],isDrink:false,visibility:'only_me',shared_by_link:true};
test('main owner renderer keeps private image, audience/link badges and pagination children',()=>{
 const Grid=mealGrid(),sentinel={type:'sentinel',props:{}},tree=Grid({posts:[post],complete:false,children:sentinel}),nodes=all(tree);
 assert.equal(tree.props['data-readiness-list'],true);assert.equal(tree.props['data-lists-all'],undefined);assert.ok(nodes.includes(sentinel));
 assert.equal(nodes.find(n=>n.type==='img').props.src,post.photoUrl);assert.equal(nodes.find(n=>n.type==='audience').props.level,'only_me');
 assert.ok(nodes.some(n=>n.type==='span'&&n.props.children==='sharedByLink'));assert.equal(nodes.find(n=>n.type==='link').props.href,'/posts/meal');
 assert.equal(Grid({posts:[post]}).props['data-lists-all'],true);
});
test('main shared-profile renderer retains social destination and hides owner-only badges',()=>{
 const tree=mealGrid()({posts:[post],shared:true}),nodes=all(tree);
 assert.equal(tree.props['data-shared-grid'],true);assert.equal(tree.props['data-readiness-list'],undefined);assert.equal(tree.props['data-lists-all'],undefined);
 assert.equal(nodes.find(n=>n.type==='link').props.href,'/social/meal');assert.ok(!nodes.some(n=>n.type==='audience'||n.props.children==='sharedByLink'));
});
function route(error,user={id:'owner'}){const calls=[],timeouts=[],db={auth:{getUser:async()=>({data:{user}})}},api=load('src/app/api/saved/route.ts',{'@/lib/cancellation':{abortSignals:{timeout:ms=>{timeouts.push(ms);return cancellationModule.abortSignals.timeout(ms);}}},'@/lib/supabase/admin':{createAdminClient:()=>db},'@/lib/posts/capture-failure':{CaptureFailureError},'next/server':{NextResponse:{json:(body,init)=>Response.json(body,init)}},'@/lib/supabase/server':{createClient:async()=>db},'@/lib/posts/items':{isUuid:v=>v==='11111111-1111-4111-8111-111111111111'},'@/lib/posts/collection-cursor':{parseCollectionCursor:v=>({at:'frozen',id:v})},'@/lib/posts/saved':{savePost:async()=>{throw error;},listSaved:async(_db,owner,cursor,q)=>{calls.push({owner,cursor,q});return{meals:[{id:'saved'}],next:'next'};},savedForSource:async(_db,owner,id)=>{calls.push({owner,id});return'saved';}}});return{api,calls,timeouts};}
test('integrated Saved GET returns page DTO/search and independently scoped source lookup',async()=>{
 const r=route(),page=await r.api.GET(new Request('https://fixture.invalid/api/saved?q=water&cursor=boundary'));assert.deepEqual(await page.json(),{meals:[{id:'saved'}],next:'next'});assert.equal(r.calls[0].q,'water');assert.equal(r.calls[0].owner,'owner');
 const response=await r.api.GET(new Request('https://fixture.invalid/api/saved?source_post_id=11111111-1111-4111-8111-111111111111'));assert.deepEqual(await response.json(),{savedMealId:'saved'});assert.equal(r.calls[1].owner,'owner');
});
test('integrated Saved POST keeps main missing404 and queued409 CaptureFailure mappings',async()=>{
 for(const [error,status]of [[new CaptureFailureError({code:'route_6798c08ac231'}),404],[Object.assign(new CaptureFailureError({code:'route_c3a1756aac70'}),{code:'42501'}),409],[Error('private details'),400]]){
  const response=await route(error).api.POST(new Request('https://fixture.invalid/api/saved',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({post_id:'11111111-1111-4111-8111-111111111111'})}));assert.equal(response.status,status);assert.ok(!(await response.text()).includes('private details'));
 }
});


test('Saved GET keeps its registered sign-in response and rejects malformed pagination before reading',async()=>{
 const signedOut=route(undefined,null),response=await signedOut.api.GET(new Request('https://fixture.invalid/api/saved'));
 assert.equal(response.status,401);assert.deepEqual(await response.json(),{message_code:'route_ac6a88b19530'});assert.equal(signedOut.calls.length,0);assert.deepEqual(signedOut.timeouts,[8000]);
 for(const query of ['q='+ 'x'.repeat(81),'source_post_id=bad']){const r=route(),bad=await r.api.GET(new Request('https://fixture.invalid/api/saved?'+query));assert.equal(bad.status,400);assert.deepEqual(await bad.json(),{message_code:'error_0795a0b4a0a6'});assert.equal(r.calls.length,0);assert.equal(r.timeouts.length,0);}
});
