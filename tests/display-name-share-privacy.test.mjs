import {sharedNumbersModules} from './fixtures/shared-numbers-modules.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFileSync} from 'node:fs';
const source=ts.transpileModule(readFileSync(new URL('../src/lib/sharing/link-read.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
for(const shown of [false,true])test(`private link DTO never admits display-name fields; name visibility ${shown}`,async()=>{
 const exports={},secret='A'.repeat(22),raw={id:'meal',caption:'Lunch',eaten_at:'2026-12-07T12:00:00Z',show_name:shown,handle:'fixture',avatar_url:'/a/fixture.webp',display_name:'PRIVATE DISPLAY NAME',photos:[],items:[]};
 vm.runInNewContext(source,{exports,Request,require:name=>name==='./capability'?{validShareSecret:()=>true,shareSecretHash:async()=> 'fixturehash'}:name==='@/lib/supabase/admin'?{createAdminClient:()=>{throw Error('Unexpected DB creation')}}:sharedNumbersModules[name]??{}});
 const result=await exports.readLinkMeal(new Request('http://localhost/s/'+secret),secret,{rpc:async()=>({data:raw,error:null})},false);
 assert.equal(result.status,200);assert.equal(result.meal.handle,shown?'fixture':null);assert.equal(result.meal.avatar_url,shown?raw.avatar_url:null);assert.ok(!Object.hasOwn(result.meal,'display_name'));assert.ok(!JSON.stringify(result.meal).includes(raw.display_name));assert.equal(result.meal.caption,'Lunch');
});
