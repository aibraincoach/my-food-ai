import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import vm from'node:vm';import ts from'typescript';import{createRequire}from'node:module';
const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),id='11111111-1111-4111-8111-111111111111',at='2026-12-11T00:00:00Z';
const files={trace:'src/app/admin/posts/[id]/page.tsx',freeze:'src/app/admin/freeze-reports/page.tsx'};
function graph(kind,mode='success'){
 const controller=new AbortController(),events=[],signals=[],ranges=[],limits=[];let scopes=0,aborts=0,disposed=0,reads=0,timer;
 const pending=signal=>new Promise((_,reject)=>{if(signal.aborted)reject(signal.reason);else signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});
 const calls=Array.from({length:205},(_,n)=>({id:'call-'+n,kind:'spark_identify',started_at:at,duration_ms:1,input_tokens:1,output_tokens:2,request_text:'REQ_'+n,response_text:'RES_'+n,fdc_id:null,reference_ref:null,error:null}));
 const reports=Array.from({length:5},(_,n)=>({id:'report-'+n,user_id:id,created_at:at,events:[],user_agent:'fixture',build:'fixture',camera_permission:'granted'}));
 const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(files[kind],'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,Date,require(name){
  if(name==='react'||name==='react/jsx-runtime')return require(name);
  if(name==='next/server')return{connection:async()=>events.push('connection')};
  if(name==='next/link')return{default:({children,...props})=>React.createElement('a',props,children)};
  if(name==='next/navigation')return{notFound(){throw Error('FIXED_404');}};
  if(name==='next-intl/server')return{getTranslations:async()=>key=>key,getLocale:async()=>'en',getFormatter:async()=>({dateTime:value=>new Date(value).toISOString()})};
  if(name==='@/lib/cancellation')return{abortSignals:{scope(parents,ms){scopes++;assert.equal(events[0],'connection');assert.equal(parents.length,0);assert.equal(ms,8000);events.push('scope');if(mode.includes('pending'))timer=setTimeout(()=>controller.abort(Error('LEGACY_READ_DEADLINE')),5);return{signal:controller.signal,abort(){aborts++;controller.abort();},dispose(){disposed++;clearTimeout(timer);}};}}};
  if(name==='@/lib/admin/owner')return{requireOwner:async signal=>{signals.push(signal);assert.equal(signal,controller.signal);events.push('auth');if(mode==='auth_pending')return pending(signal);return{user:{id}};}};
  if(name==='@/lib/admin/page-open')return{requireAdminPageOpen:async()=>{events.push('nonce');if(mode==='missing_nonce')throw Error('FIXED_404');return id;}};
  if(name==='@/lib/posts/items')return{isUuid:value=>value===id};
  if(name==='@/lib/theme/font')return{font:{className:'fixture-font'}};
  if(name==='@/i18n/format')return{formatNumber:(_locale,value)=>String(value)};
  if(name==='@/lib/diagnostics/labels')return{eventLabel:()=>'',permissionKey:{granted:'cameraGranted'}};
  if(name==='@/lib/supabase/admin')return{createAdminClient(signal){signals.push(signal);assert.equal(signal,controller.signal);events.push('service');return{from(table){assert.equal(table,kind==='trace'?'model_calls':'freeze_reports');let range;const query={select(){return query;},eq(){return query;},order(){return query;},range(from,to){range=[from,to];ranges.push(range);return query;},limit(n){limits.push(n);return query;},async abortSignal(querySignal){signals.push(querySignal);assert.equal(querySignal,controller.signal);reads++;events.push('query');if(mode==='query_pending'||mode==='second_query_pending'&&reads===2)return pending(querySignal);if(mode==='query_error')return{data:null,error:Error('synthetic read refusal')};if(mode==='spent_after_first')controller.abort(Error('SPENT_PAGE_BUDGET'));return{data:kind==='trace'?calls.slice(range[0],range[1]+1):reports,error:null};}};return query;}};}};
  throw Error('Unexpected dependency '+name);
 }});
 return{controller,events,signals,ranges,limits,run:async()=>{const Page=exports.default,outer=Page({params:Promise.resolve({id})}),child=outer.props.children;return child.type(child.props);},facts:()=>({scopes,aborts,disposed,reads})};
}
for(const kind of ['trace','freeze']){
 test(kind+' actual page shares one deadline across auth/service/query, preserves complete output and finally',async()=>{const g=graph(kind),html=renderToStaticMarkup(await g.run());assert.deepEqual(g.facts(),{scopes:1,aborts:1,disposed:1,reads:kind==='trace'?3:1});assert.ok(g.signals.every(s=>s===g.controller.signal));assert.equal(g.controller.signal.aborted,true);if(kind==='trace'){assert.deepEqual(g.ranges,[[0,99],[100,199],[200,299]]);assert.ok(html.includes('REQ_204'));assert.ok(html.includes('RES_204'));}else{assert.deepEqual(g.limits,[50]);assert.ok(html.includes('report-')===false);}});
 test(kind+' pending authentication cancels within shared scope without service read',{timeout:2000},async()=>{const g=graph(kind,'auth_pending');await assert.rejects(g.run(),/LEGACY_READ_DEADLINE/);assert.deepEqual(g.facts(),{scopes:1,aborts:1,disposed:1,reads:0});assert.equal(g.events.includes('service'),false);});
 test(kind+' pending query observes the same auth/client deadline and cleans finally',{timeout:2000},async()=>{const g=graph(kind,'query_pending');await assert.rejects(g.run(),/LEGACY_READ_DEADLINE/);assert.deepEqual(g.facts(),{scopes:1,aborts:1,disposed:1,reads:1});assert.ok(g.signals.every(s=>s===g.controller.signal));});
 test(kind+' query error preserves failure and finally abort/dispose',async()=>{const g=graph(kind,'query_error');await assert.rejects(g.run(),kind==='trace'?/modelCallsLoadFailed/:/Freeze reports could not be read/);assert.deepEqual(g.facts(),{scopes:1,aborts:1,disposed:1,reads:1});});
 test(kind+' missing page nonce refuses before private query and disposes scope',async()=>{const g=graph(kind,'missing_nonce');await assert.rejects(g.run(),/FIXED_404/);assert.deepEqual(g.facts(),{scopes:1,aborts:1,disposed:1,reads:0});assert.equal(g.events.includes('service'),false);});
}
test('trace spent first batch cannot start another query or refresh the budget',async()=>{const g=graph('trace','spent_after_first');await assert.rejects(g.run(),/SPENT_PAGE_BUDGET/);assert.deepEqual(g.facts(),{scopes:1,aborts:1,disposed:1,reads:1});assert.equal(g.ranges.length,1);});
test('trace pending second batch uses original scope rather than a new eight seconds',{timeout:2000},async()=>{const g=graph('trace','second_query_pending');await assert.rejects(g.run(),/LEGACY_READ_DEADLINE/);assert.deepEqual(g.facts(),{scopes:1,aborts:1,disposed:1,reads:2});assert.equal(g.ranges.length,2);assert.ok(g.signals.every(s=>s===g.controller.signal));});
