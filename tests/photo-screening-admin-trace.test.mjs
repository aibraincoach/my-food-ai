import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
import * as cancellation from '../src/lib/cancellation.ts';
const id='10000000-0000-4000-8000-000000000001',actor='20000000-0000-4000-8000-000000000001',nonce='30000000-0000-4000-8000-000000000001';
// Export the existing async body only for this VM harness, preserving its code.
const source=fs.readFileSync('src/app/admin/posts/[id]/page.tsx','utf8').replace('async function PostTraceContent','export async function PostTraceContent');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
for(const mode of ['safe','held','changed-on-second-page'])test('actual trace page uses audited screened projection '+mode,async()=>{
 const calls=[],exports={},row={id,kind:'spark_identify',started_at:'2026-12-12T00:00:00Z',duration_ms:1,input_tokens:null,output_tokens:null,fdc_id:null,reference_ref:null,request_text:'offline',response_text:null,error:null};
 const modules={'@/lib/cancellation':cancellation,'@/lib/admin/page-open':{requireAdminPageOpen:async()=>nonce},'@/lib/supabase/admin':{createAdminClient:()=>({rpc:async(name,args)=>{calls.push({name,args});return mode==='held'||mode==='changed-on-second-page'&&calls.length>1?{data:null,error:{code:'42501'}}:{data:mode==='changed-on-second-page'?Array.from({length:100},()=>({...row})):[],error:null};}})},'next-intl/server':{getTranslations:async()=>()=> 'fixture',getLocale:async()=>'en'},'@/i18n/format':{formatNumber:String},'next/link':{},react:{},'react/jsx-runtime':{jsx:()=>null,jsxs:()=>null},'next/navigation':{notFound(){throw Error('FIXED_404');}},'@/lib/admin/owner':{requireOwner:async()=>({user:{id:actor}})},'@/lib/posts/items':{isUuid:v=>v===id},'@/lib/theme/font':{font:{className:''}},'next/server':{connection:async()=>{}}};
 vm.runInNewContext(code,{exports,require:name=>{assert.ok(name in modules,name);return modules[name];}});
 const run=()=>exports.PostTraceContent({params:Promise.resolve({id})});if(mode==='safe')await run();else await assert.rejects(run(),/FIXED_404/);
 assert.equal(calls.length,mode==='changed-on-second-page'?2:1);
 for(const call of calls){assert.equal(call.name,'admin_read_screened_trace');assert.equal(call.args.p_actor,actor);assert.equal(call.args.p_post,id);assert.equal(call.args.p_request_nonce,nonce);}
 if(calls.length>1){assert.equal(calls[1].args.p_before_id,id);assert.equal(calls[1].args.p_before,row.started_at);}
});
