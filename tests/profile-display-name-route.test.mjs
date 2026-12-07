import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFileSync} from 'node:fs';
import * as service from '../src/lib/social/display-name.ts';
const source=ts.transpileModule(readFileSync(new URL('../src/app/api/profile/display-name/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture({user=true,authError=null,rpcError=null}={}){
 let value=null;const calls=[],db={auth:{getUser:async()=>({data:{user:user?{id:'owner'}:null},error:authError})},rpc:async(name,args)=>{calls.push({name,args});value=args.p_name;return{data:{display_name:value},error:rpcError}}},exports={};
 vm.runInNewContext(source,{exports,Response,Object,require:name=>name==='@/lib/supabase/server'?{createClient:async()=>db}:service});
 return {api:exports,calls,get value(){return value;}};
}
const request=body=>new Request('http://localhost/api/profile/display-name',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
test('unauthenticated or auth-error saves do not reach profile data',async()=>{
 for(const options of [{user:false},{authError:{code:'failed'}}]){const f=fixture(options);assert.equal((await f.api.PATCH(request({display_name:'Name'}))).status,401);assert.equal(f.calls.length,0);}
});
test('owner sets, changes and clears with private no-store responses; no target account accepted',async()=>{
 const f=fixture();for(const input of [' Ray Tan ','太郎','']){const response=await f.api.PATCH(request({display_name:input}));assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal((await response.json()).display_name,input.trim()||null);assert.equal(f.value,input.trim()||null);}
 for(const body of [{display_name:'No',user_id:'other'},[],{}, {display_name:42}])assert.equal((await f.api.PATCH(request(body))).status,400);assert.equal(f.calls.length,3);
});
test('unapplied schema and rejected DB writes fail closed without retries',async()=>{
 for(const [code,status]of[['23514',400],['42883',503],['42501',403],['P0002',404]]){const f=fixture({rpcError:{code}});assert.equal((await f.api.PATCH(request({display_name:'Name'}))).status,status);assert.equal(f.calls.length,1);}
});

test('all fourteen internal bidi/separator characters return400 before any RPC',async()=>{
 const f=fixture();
 for(const point of [0x061c,0x200e,0x200f,0x202a,0x202b,0x202c,0x202d,0x202e,0x2066,0x2067,0x2068,0x2069,0x2028,0x2029])assert.equal((await f.api.PATCH(request({display_name:'A'+String.fromCodePoint(point)+'B'}))).status,400);
 assert.equal(f.calls.length,0);
});
