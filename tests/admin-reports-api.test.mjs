import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
const compiled=path=>ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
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
 assert.match(page,/copy\.thumbsDownEmpty/);assert.match(page,/copy\.wrongNumbersEmpty/);
 assert.match(page,/copy\.reportsLoading/);
 assert.match(page,/copy\.reportsLoadFailed/);
  assert.match(page,/copy\.reportsTotalsFailed/);
  assert.match(page,/readAdminFeedbackTotals/);
  assert.match(page,/copy\.reportReasonsCol/);
  assert.match(page,/copy\.reportTookCol/);
  assert.match(page,/lists\.down\.rows/);assert.match(page,/lists\.numbers\.rows/);
  assert.match(page,/analysis_duration_ms/);
  assert.doesNotMatch(page,/photoCol|adminReportThumbnail/);
 assert.match(page,/Reports could not be read/);
 assert.match(page,/if\(report\.meal_deleted\)return <span[^>]*>\{copy\.mealRemoved\}<\/span>/,'a removed meal is words, not a link');
 assert.match(page,/`\/admin\/reports\/\$\{report\.id\}\$\{back\}`/);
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

const row=(id,more)=>({id,post_id:'00000000-0000-4000-8000-0000000000b1',user_id:'u1',handle:'mei',reason:'none',reasons:[],note:'',created_at:'2026-12-25T10:00:00Z',analysis_duration_ms:null,meal_kind:null,meal_caption:'',meal_deleted:false,photo_id:null,...more});
/** Renders the page; `lists` answers for the database. */
const show=async(role,{refuse=false,params={},lists={down:{rows:[],more:false},numbers:{rows:[],more:false}}}={})=>{
 let totals=0,asked;const exports={},el=(type,props)=>typeof type==='function'?type(props??{}):{type,props},copy=JSON.parse(readFileSync(new URL('../messages/en.json',import.meta.url),'utf8')).adminConsole;
 vm.runInNewContext(compiled('../src/app/admin/reports/page.tsx'),{exports,encodeURIComponent,Error,Number,Math,require(id){
  if(id==='react/jsx-runtime')return{jsx:el,jsxs:el,Fragment:'fragment'};
  if(id==='react')return{Suspense:'suspense'};if(id==='next/link')return{default:'a'};if(id==='next/server')return{connection:async()=>{}};if(id==='next-intl/server')return{getTimeZone:async()=>'UTC'};
  if(id==='@/components/ui/Icon')return{Icon:'icon'};
  if(id==='@/lib/cancellation')return{abortSignals:{scope:()=>({signal:new AbortController().signal,abort(){},dispose(){}})}};
  if(id==='@/lib/admin/owner')return{requireOwner:async()=>({user:{id:'u',email:'staff@example.com'},role})};
  if(id==='@/lib/admin/content')return{readAdminReportLists:async(...args)=>{asked=args.slice(0,2);return lists;},readAdminFeedbackTotals:async()=>{totals+=1;if(refuse)throw new Error('Totals could not be read.');return[];}};
  if(id==='@/lib/admin/console-copy')return{consoleCopy:copy};
  if(id==='@/lib/admin/report-present')return{feedbackTotalColumns:()=>[],parseWaitBenchmark:()=>null,reportSlowerThanP90:ms=>ms>100000,formatReportDuration:s=>s+' s',downReasonLabel:r=>'reason:'+r,numberReportReasonLabel:r=>'number:'+r};
  if(id==='@/lib/posts/wait-stats')return{readWaitTimes:async()=>null};
  if(id==='../console-presentation')return{ConsoleFrame:'frame',ConsoleTime:'time'};
  throw Error(id);
 }});
 const page=exports.default({searchParams:Promise.resolve(params)}).props.children,seen=JSON.stringify(typeof page.type==='function'?await page.type(page.props):await page);
 return{totals,asked,seen,copy};
};
test('an admin who is not the owner reads the reports without the totals, and without an error that Try again can never clear',async()=>{
 for(const [role,refuse,want] of [['admin',true,[0,true,false,false]],['owner',false,[1,true,true,false]],['owner',true,[1,true,false,true]]]){
  const {totals,seen,copy}=await show(role,{refuse});
  assert.deepEqual([totals,seen.includes(copy.thumbsDownEmpty)&&seen.includes(copy.wrongNumbersEmpty),seen.includes(copy.feedbackTotalsLegend.slice(0,40)),seen.includes(copy.reportsTotalsFailed)],want);
 }
});
test('thumbs-downs and wrong-number reports have their own lists, and Show more keeps what is already shown',async()=>{
 const lists={down:{more:true,rows:[row('00000000-0000-4000-8000-0000000000a1',{reasons:['too_slow','wrong_food'],note:'The egg was tofu.',analysis_duration_ms:271000,meal_kind:'photo',photo_id:'00000000-0000-4000-8000-0000000000c1',meal_caption:'Breakfast'}),row(null,{meal_kind:'typed'})]},
  numbers:{more:false,rows:[row('00000000-0000-4000-8000-0000000000a2',{reason:'high'})]}};
 const {seen,asked}=await show('owner',{lists,params:{down:'50'}}),[down,numbers]=seen.split('Wrong numbers, newest first');
 assert.deepEqual(asked,[50,25]);
 for(const text of ['reason:too_slow','reason:wrong_food','The egg was tofu.','Breakfast','271 s','Photo',' · slower than 9 in 10','/api/admin/meals/00000000-0000-4000-8000-0000000000b1/photos/00000000-0000-4000-8000-0000000000c1','No reason','/admin/reports?down=75'])assert.ok(down.includes(text),text);
 assert.ok(down.includes('"/admin/reports/00000000-0000-4000-8000-0000000000a1?down=50"'));
 assert.ok(down.includes('"/admin/posts/00000000-0000-4000-8000-0000000000b1"'),'a thumbs-down without a report opens the meal itself');
 assert.ok(!down.includes('number:')&&numbers.includes('number:high')&&!numbers.includes('reason:'));
 assert.equal((await show('owner',{params:{down:'99999',numbers:'x'}})).asked.join(),'25,25','a made-up count is not used');
});
