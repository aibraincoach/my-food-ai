import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import{createRequire}from'node:module';
const require=createRequire(import.meta.url),React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{createTranslator}=require('next-intl'),messages=JSON.parse(fs.readFileSync('messages/en.json','utf8'));
const helpers={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/admin/people.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:helpers,require(name){if(name==='server-only')return{};if(name==='./owner')return{requireOwner:async()=>{}};if(name==='@/lib/supabase/admin')return{createAdminClient(){throw Error('No service access in display test');}};throw Error(name);},Date});
const presentation={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/app/admin/people/presentation.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports:presentation,require(name){if(name==='react/jsx-runtime')return require(name);if(name==='next/link')return{default:({children,...props})=>React.createElement('a',props,children)};if(name==='@/i18n/format')return{formatNumber:(_l,n)=>String(n),formatDate:()=>''};throw Error(name);},Date});
function pageModule(file,{accounts=false,stats=false,person=false}={}){
 const exports={},code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(code,{exports,require(name){if(name==='react'||name==='react/jsx-runtime')return require(name);if(name==='next/link')return{default:({children,...props})=>React.createElement('a',props,children)};if(name==='next/server')return{connection:async()=>{}};if(name==='next/navigation')return{notFound(){throw Error('404');}};if(name==='next-intl/server')return{getTranslations:async()=>createTranslator({locale:'en',namespace:'admin',messages}),getLocale:async()=>'en',getTimeZone:async()=>'UTC'};if(name==='@/lib/admin/owner')return{requireOwner:async()=>{}};if(name==='@/lib/admin/people')return{...helpers,readPeopleAccounts:async()=>accounts,readPeopleOverview:async()=>stats,readPeopleStats:async()=>stats,readPersonAccount:async()=>person};if(name==='@/lib/posts/items')return{isUuid:()=>true};if(name==='./presentation'||name==='../presentation')return presentation;if(name==='@/i18n/format')return{formatNumber:(_l,n)=>String(n),formatDate:()=>''};throw Error(name);},Date});return exports.default;
}
const emptyStats={ok:true,stats:{groups:[],counts:{signup:0,today:0,week:0,error:0},daily:[],metadata:[],person_errors:[],person_error_count:0,person_agent:[]}};
async function render(file,mocks,search={}){const Page=pageModule(file,mocks),outer=Page({params:Promise.resolve({id:'fixture'}),searchParams:Promise.resolve(search)}),inner=outer.props.children;return renderToStaticMarkup(await inner.type(inner.props));}
for(const [name,mocks,alerts]of [['accounts',{accounts:{ok:false},stats:emptyStats},1],['statistics',{accounts:{ok:true,accounts:[],total:0},stats:{ok:false}},1],['both',{accounts:{ok:false},stats:{ok:false}},2]])test('overview '+name+' failed read is visibly unavailable',async()=>{const html=await render('src/app/admin/people/page.tsx',mocks);assert.equal((html.match(/role="alert"/g)??[]).length,alerts);assert.ok(html.includes(messages.admin.peopleLoadFailed));});
test('person Auth and aggregate failures both remain visible',async()=>{const html=await render('src/app/admin/people/[id]/page.tsx',{person:{ok:false},stats:{ok:false}});assert.equal((html.match(/role="alert"/g)??[]).length,2);assert.ok(!html.includes('>0<'));});


test('actual overview and Pages render independent group controls while preserving account pagination',async()=>{
 const stats={...emptyStats,stats:{...emptyStats.stats,counts:{signup:101,today:101,week:101,error:101},groups:[{kind:'signup',id:'signup-first',handle:'signup-first'},{kind:'today',id:'today-second',handle:'today-second'}]}};
 const html=await render('src/app/admin/people/page.tsx',{accounts:{ok:true,accounts:[],total:200},stats},{page:'3',group:'today',groupPage:'2'});
 const hrefs=Array.from(html.matchAll(/href="([^"]+)"/g),m=>m[1].replaceAll('&amp;','&'));
 for(const href of ['/admin/people?page=3&group=signup&groupPage=2','/admin/people?page=3&group=today&groupPage=3','/admin/people?page=3&group=week&groupPage=2','/admin/people?page=4&group=today&groupPage=2'])assert.ok(hrefs.includes(href),href);
 assert.ok(!hrefs.includes('/admin/people?page=3&group=signup&groupPage=3'),'signup stayed on page1 while today is page2');
 assert.ok(html.includes('signup-first'));assert.ok(html.includes('today-second'));
});
test('invalid group and unbound groupPage render page1 group links and do not carry invalid input into account links',async()=>{
 const stats={...emptyStats,stats:{...emptyStats.stats,counts:{signup:101,today:101,week:0,error:0}}};
 const html=await render('src/app/admin/people/page.tsx',{accounts:{ok:true,accounts:[],total:200},stats},{page:'3',group:'constructor',groupPage:'99'});
 const hrefs=Array.from(html.matchAll(/href="([^"]+)"/g),m=>m[1].replaceAll('&amp;','&'));
 assert.ok(hrefs.includes('/admin/people?page=3&group=signup&groupPage=2'));assert.ok(hrefs.includes('/admin/people?page=3&group=today&groupPage=2'));
 assert.ok(hrefs.includes('/admin/people?page=4'));assert.ok(!html.includes('constructor'));assert.ok(!html.includes('groupPage=99'));
});
