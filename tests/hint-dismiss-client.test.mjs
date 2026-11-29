import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
function fixture(error=null) {
 const exports={},calls=[];let clients=0;
 const code=ts.transpileModule(fs.readFileSync(new URL('../src/lib/profile/hints.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
 vm.runInNewContext(code,{exports,require:name=>{assert.equal(name,'@/lib/supabase/client');return{createClient:()=>{clients++;return{rpc:async(name,args)=>{calls.push({name,args:JSON.parse(JSON.stringify(args))});return{error}}}}}}});
 return{...exports,calls,clients:()=>clients};
}
test('hint dismissal uses the authenticated browser RPC once for every supported hint',async()=>{
 for(const key of ['capture','thread','thumbs','modes']){const f=fixture();await f.dismissHint(key);assert.deepEqual(f.calls,[{name:'dismiss_hint',args:{hint_key:key}}]);assert.equal(f.clients(),1)}
});
test('invalid hints do not create a client or make a request',async()=>{
 const f=fixture();await assert.rejects(f.dismissHint('other'),/Unknown hint/);assert.equal(f.clients(),0);assert.deepEqual(f.calls,[]);
});
test('a refused hint save rejects once so the caller can release its optimistic claim',async()=>{
 const f=fixture({message:'refused'});await assert.rejects(f.dismissHint('thumbs'),/Hint could not be saved/);assert.equal(f.calls.length,1);assert.equal(f.clients(),1);
});
