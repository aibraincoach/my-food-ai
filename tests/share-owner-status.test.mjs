import * as cancellationModule from '../src/lib/cancellation.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
function fixture(){
 const exports={},calls=[];
 const source=readFileSync(new URL('../src/lib/sharing/owner-status.ts',import.meta.url),'utf8');
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,AbortSignal,require(name){if(name==='@/lib/cancellation')return cancellationModule;throw Error('Unexpected browser dependency: '+name);}});
 const db={auth:{getSession(){throw Error('No Auth calls');},getUser(){throw Error('No Auth calls');}},rpc(name,args){calls.push({name,args});return{async abortSignal(){return{data:args.p_ids.map(post_id=>({post_id,shared_by_link:true})),error:null};}};}};
 return{...exports,db,calls};
}
test('following cards and anonymous viewers perform no owner-status RPC',async()=>{
 for(const viewer of ['stranger',null]){const f=fixture();assert.equal((await f.ownerLinkStatuses(f.db,viewer,[{id:'other-post',user_id:'owner'}])).size,0);assert.equal(f.calls.length,0);}
});
test('mixed cards query only the cached viewer own ids, deduplicated in bounded batches',async()=>{
 const f=fixture(),rows=Array.from({length:51},(_,i)=>({id:'own-'+i,user_id:'owner'}));
 rows.push({id:'other-post',user_id:'other'},rows[0]);
 const result=await f.ownerLinkStatuses(f.db,'owner',rows);
 assert.equal(result.size,51);assert.deepEqual(f.calls.map(c=>c.args.p_ids.length),[50,1]);
 assert.ok(f.calls.every(c=>c.name==='owner_meal_link_status'&&c.args.p_ids.every(id=>id.startsWith('own-'))));
});
test('empty cards and absent viewer never call Auth or RPC',async()=>{
 const f=fixture();
 assert.equal((await f.ownerLinkStatuses(f.db,'owner',[])).size,0);
 assert.equal((await f.ownerLinkStatuses(f.db,undefined,[{id:'own',user_id:'owner'}])).size,0);
 assert.equal(f.calls.length,0);
});
