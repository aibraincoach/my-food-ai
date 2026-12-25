import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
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

test('the admin nav shows the reports badge only when the unopened count is above zero, and removed meals stay openable so the badge can clear',()=>{
 const frame=readFileSync(new URL('../src/app/admin/console-presentation.tsx',import.meta.url),'utf8');
 assert.match(frame,/function ReportsNavBadge/);
 assert.match(frame,/state\.count\s*<=\s*0\)\s*return null/);
 assert.match(frame,/reportsNav !== undefined/);
 const page=readFileSync(new URL('../src/app/admin/reports/page.tsx',import.meta.url),'utf8');
 assert.match(page,/copy\.reportsEmpty/);
 assert.match(page,/copy\.reportsLoading/);
 assert.match(page,/copy\.reportsLoadFailed/);
  assert.match(page,/copy\.reportsTotalsFailed/);
  assert.match(page,/readAdminFeedbackTotals/);
  assert.match(page,/copy\.reportReasonsCol/);
  assert.match(page,/copy\.reportTookCol/);
  assert.match(page,/report\.kind==='down'\?reasonList/);
  assert.match(page,/analysis_duration_ms/);
  assert.doesNotMatch(page,/photoCol|adminReportThumbnail/);
 assert.match(page,/Reports could not be read/);
 assert.match(page,/report\.meal_deleted\?copy\.mealRemoved:copy\.openMeal/);
 assert.match(page,/href=\{`\/admin\/reports\/\$\{report\.id\}/);
 const detail=readFileSync(new URL('../src/app/admin/reports/[id]/page.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(detail,/markReportOpened\(/,'GET render must not write');
 assert.match(detail,/!report\.opened_at && <OpenReport reportId=\{id\}\/>/);
 assert.match(detail,/reportedNutrition\(report\.snapshot\)\.calories/);
 assert.doesNotMatch(detail,/adminReportThumbnail|reportedMacroLine|reportedFood/);
 assert.equal((detail.match(/copy\.mealRemoved/g)||[]).length,1,'Meal removed appears once');
});
test('readAdminReports uses the same RPC failure error for groups and list branches',()=>{
 const src=readFileSync(new URL('../src/lib/admin/content.ts',import.meta.url),'utf8');
 assert.match(src,/admin_report_groups[\s\S]*?throw Error\('Reports could not be read\.'\)/);
 assert.match(src,/admin_read_reports[\s\S]*?throw Error\('Reports could not be read\.'\)/);
});
