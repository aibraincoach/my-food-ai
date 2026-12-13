import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {ioError} from '../src/lib/worker/io-error.ts';
for(const [code,message,status,busy]of [['PT409','Meal work is still running',409,true],['PT409','Meal changed during leftovers removal',409,false],['XX000','Database failed',503,false]])test(`leftovers DELETE ${message} preserves conflict meaning for replacement`,async()=>{
 const photo='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',post='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 const q={select(){return q;},eq(){return q;},async maybeSingle(){return {data:{id:photo,not_eaten:true},error:null};}};
 const client={auth:{async getUser(){return {data:{user:{id:'owner'}}};}},from(){return q;}};
 const exports={},noop=()=>null,imports={
  'next/server':{after(){assert.fail('Conflicted deletion queues no after work');},NextResponse:{json:(body,init)=>Response.json(body,init)}},
  '@/lib/supabase/server':{createClient:async()=>client},'@/lib/supabase/admin':{createAdminClient:()=>({})},'@/lib/limits/user-cap':{capUser:async()=>null},'@/lib/posts/items':{isUuid:()=>true},
  '@/lib/posts/remove-leftovers-photo':{removeLeftoversPhoto:async()=>{throw ioError('Leftovers photo could not be removed.',{code,message},status);}},
 };
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/app/api/posts/[id]/media/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>imports[name]??new Proxy({},{get:()=>noop}),Response,URL});
 const response=await exports.DELETE(new Request(`http://local/api/posts/${post}/media?media_id=${photo}`,{method:'DELETE'}),{params:Promise.resolve({id:post})});
 assert.equal(response.status,status);const body=await response.json();assert.equal(body.message_code,'route_0c82f1c92275');assert.equal(body.code,busy?'leftovers_removal_busy':undefined);
});
