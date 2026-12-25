import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
import {DRINK_TILES,TILE_SIZES} from '../src/lib/intake/intake.ts';
import {TEA_REFERENCES} from '../src/lib/intake/tea-references.ts';
import {parseDrinkInput} from '../src/lib/intake/post-drink.ts';
import {ioError} from '../src/lib/worker/errors.ts';
function fixture(resolve){
 const exported={},calls=[],snapshot={version:'sql-issued-unchanged',eaten_at:'2026-01-01T00:00:00Z',servings:1,items:[{id:'item',name:'Coffee, cup',portion_text:'240 ml',portion_grams:240,nutrition:{micronutrients:[]}}]};
 const mocks={'@/lib/worker/errors':{ioError},'@/lib/intake/intake':{DRINK_TILES,TILE_SIZES},'@/lib/intake/tea-references':{TEA_REFERENCES},'@/lib/intake/post-drink':{parseDrinkInput,resolveDrinkFacts:resolve}};
 const code=ts.transpileModule(fs.readFileSync('src/lib/posts/saved-copy-repair.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports:exported,require(name){assert.ok(name in mocks,name);return mocks[name];}});
 const db={from(){throw Error('Repair must not make independent table writes');},async rpc(name,args){calls.push({name,args});return{data:name==='saved_copy_repair_snapshot'?snapshot:args.p_rows!==null,error:null};}};
 return{repair:exported.repairSavedCopy,calls,snapshot,db};
}
test('prepared facts finish before the sole atomic write, with the complete before state and original intent',{timeout:5000},async()=>{
 let finish,entered;const wait=new Promise(resolve=>{finish=resolve;}),started=new Promise(resolve=>{entered=resolve;});
 const f=fixture(async()=>{entered();await wait;return{caffeineMg:95,nutrition:{source_ref:'fixture'}};});
 const intent=[{label:'Coffee, cup',ml:240,amount:7}];const pending=f.repair(f.db,'post','owner',intent);
 await started;assert.deepEqual(f.calls.map(call=>call.name),['saved_copy_repair_snapshot','repair_saved_copy']);
 finish();await pending;assert.equal(f.calls.length,3);const commit=f.calls[2];assert.equal(commit.name,'repair_saved_copy');
 assert.equal(commit.args.p_post_id,'post');assert.equal(commit.args.p_user_id,'owner');assert.equal(commit.args.p_before,f.snapshot);assert.equal(commit.args.p_before.version,'sql-issued-unchanged');assert.equal(commit.args.p_intent,intent);
 assert.deepEqual(JSON.parse(JSON.stringify(commit.args.p_rows)),[{post_item_id:'item',name:'Coffee, cup',nutrition:{source_ref:'fixture'},intake:{kind:'caffeine',ml:240,amount:95,label:'Coffee, cup'}}]);
});
test('a saved drink that names no item leaves the food alone; empty intent still uses an atomic clear',async()=>{
 for(const intent of [[{label:'Mystery brew',ml:240}],[]]){
  const f=fixture(()=>{throw Error('Unknown intake must not resolve a fabricated drink');});await f.repair(f.db,'post','owner',intent);
  const rows=JSON.parse(JSON.stringify(f.calls[2].args.p_rows));assert.deepEqual(rows,[]);
 }
});
test('a drink of an unknown size asks only for stripping of its own item',async()=>{
 const f=fixture(()=>{throw Error('Unknown intake must not resolve a fabricated drink');});await f.repair(f.db,'post','owner',[{label:'Coffee, cup',ml:1}]);
 assert.deepEqual(JSON.parse(JSON.stringify(f.calls[2].args.p_rows)),[{post_item_id:'item',name:'Coffee, cup',nutrition:null,intake:null}]);
});
test('a failed fact lookup makes no repair write; stale and cancelled commit codes survive wrapping',async()=>{
 const f=fixture(async()=>{throw Error('scripted provider failure');});await assert.rejects(f.repair(f.db,'post','owner',[{label:'Coffee, cup',ml:240}]),/scripted provider failure/);assert.equal(f.calls.length,2);
 for(const code of ['PT409','PT410']){const f=fixture(async()=>({nutrition:{},caffeineMg:95})),rpc=f.db.rpc;f.db.rpc=async(name,args)=>name==='repair_saved_copy'?{data:null,error:{code},status:409}:rpc(name,args);await assert.rejects(f.repair(f.db,'post','owner',[]),error=>error.code===code);}
});

test('zero-caffeine prepared facts retain the existing RPC refusal rather than changing intake policy',async()=>{
 const f=fixture(async()=>({nutrition:{},caffeineMg:0})),rpc=f.db.rpc;f.snapshot.items[0].name='Black tea, mug';
 f.db.rpc=async(name,args)=>{if(name!=='repair_saved_copy'||args.p_rows===null)return rpc(name,args);assert.equal(args.p_rows[0].intake.kind,'caffeine');assert.equal(args.p_rows[0].intake.amount,0);return{data:null,error:{code:'22023'},status:400};};
 await assert.rejects(f.repair(f.db,'post','owner',[{label:'Black tea, mug',ml:300}]),error=>error.code==='22023');
});

test('an already-applied retry validates its committed state without a provider lookup or new write',async()=>{
 const f=fixture(()=>{throw Error('A committed repair retry must not call the provider');}),rpc=f.db.rpc;
 f.db.rpc=async(name,args)=>name==='repair_saved_copy'?{data:true,error:null}:rpc(name,args);
 await f.repair(f.db,'post','owner',[{label:'Coffee, cup',ml:240}]);assert.equal(f.calls.length,1);
});
