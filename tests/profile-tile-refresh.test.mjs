import * as cancellationModule from '../src/lib/cancellation.ts';
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';import ts from 'typescript';
const id='11111111-1111-4111-8111-111111111111';
function route({user={id:'owner'},fail=false,post={id,items:[{name:'joined nutrition'}]}}={}){
 const calls=[],timeouts=[],exports={},db={auth:{getUser:async()=>({data:{user}})}};
 const code=ts.transpileModule(readFileSync(new URL('../src/app/api/profile/posts/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,URL,require(name){
  if(name==='@/lib/cancellation')return{abortSignals:{timeout:ms=>{timeouts.push(ms);return cancellationModule.abortSignals.timeout(ms);}}};
  if(name==='next/server')return{NextResponse:{json:(body,init)=>Response.json(body,init)}};
  if(name==='@/lib/supabase/server')return{createClient:async()=>db};
  if(name==='@/lib/posts/items')return{isUuid:value=>/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)};
  if(name==='@/lib/posts/collection-cursor')return{parseCollectionCursor:()=>{throw Error('unexpected cursor');}};
  if(name==='@/lib/posts/grid')return{getProfileGrid:()=>{throw Error('must not page');},getProfileGridPost:async(client,owner,value)=>{assert.equal(client,db);calls.push({owner,id:value});if(fail)throw Error('private details');return post;}};
  throw Error(name);
 }});
 return{calls,timeouts,get:query=>exports.GET(new Request('https://fixture.invalid/api/profile/posts?'+query))};
}
test('tile refresh accepts exactly one UUID scoped to the authenticated session and returns the enriched DTO',async()=>{
 const p=route(),response=await p.get('post_id='+id);assert.equal(response.status,200);assert.equal((await response.json()).post.items[0].name,'joined nutrition');assert.deepEqual(p.calls,[{owner:'owner',id}]);assert.deepEqual(p.timeouts,[8000]);
});
test('tile refresh rejects cursor/search/unknown parameters and malformed or duplicate ids before any read',async()=>{
 for(const query of ['post_id=bad','post_id='+id+'&cursor=x','post_id='+id+'&q=food','post_id='+id+'&post_id='+id,'post_id='+id+'&owner=other']){const p=route();assert.equal((await p.get(query)).status,400,query);assert.equal(p.calls.length,0);assert.equal(p.timeouts.length,0);}
});
test('signed-out refresh cannot read and missing/failed owned tiles disclose no private error',async()=>{
 const signedOut=route({user:null});assert.equal((await signedOut.get('post_id='+id)).status,401);assert.equal(signedOut.calls.length,0);assert.deepEqual(signedOut.timeouts,[8000]);
 const missing=await route({post:null}).get('post_id='+id);assert.equal(missing.status,200);assert.deepEqual(await missing.json(),{post:null});
 const failed=await route({fail:true}).get('post_id='+id);assert.equal(failed.status,503);assert.deepEqual(await failed.json(),{message_code:'error_0795a0b4a0a6'});
});
