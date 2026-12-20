import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
const compiled=path=>ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function load(route,path,calls){
 const exports={};
 vm.runInNewContext(compiled(path),{exports,Request,Response,require(name){
  if(name==='@/lib/admin/api')return{adminApi:async(_request,read)=>Response.json(await read(new AbortController().signal))};
  if(name==='@/lib/admin/console')return{readUnopenedReportCount:async()=>{calls.push('count');return 7;},markReportOpened:async(id)=>{calls.push('open:'+id);return true;}};
  throw Error(name);
 }});
 return exports;
}
test('GET /api/admin/reports/count delegates to the audited count reader',async()=>{
 const calls=[],route=load('count','../src/app/api/admin/reports/count/route.ts',calls);
 const r=await route.GET(new Request('http://127.0.0.1/api/admin/reports/count'));
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{count:7});assert.deepEqual(calls,['count']);
});
test('POST /api/admin/reports/[id]/open delegates to the audited mark-opened writer',async()=>{
 const calls=[],route=load('open','../src/app/api/admin/reports/[id]/open/route.ts',calls);
 const r=await route.POST(new Request('http://127.0.0.1/api/admin/reports/abc/open',{method:'POST'}),{params:Promise.resolve({id:'11111111-1111-4111-8111-111111111111'})});
 assert.equal(r.status,200);assert.deepEqual(await r.json(),{opened:true});assert.deepEqual(calls,['open:11111111-1111-4111-8111-111111111111']);
});
