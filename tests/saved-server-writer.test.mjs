import * as collectionCursor from '../src/lib/posts/collection-cursor.ts';
import * as cancellationModule from '../src/lib/cancellation.ts';
import * as mediaStore from '../src/lib/media/store/supabase.ts';
import {threadVmRequire} from './fixtures/thread-vm-require.mjs';
import {repairSavedCopy} from '../src/lib/posts/saved-copy-repair.ts';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
import {CaptureFailureError} from '../src/lib/posts/capture-failure.ts';import {CopyOperationError} from '../src/lib/posts/copy-operation.ts';import {validEatenAt} from '../src/lib/posts/eaten-at.ts';
const id='14040000-0000-4000-8000-000000000001',post='14040000-0000-4000-8000-000000000002',owner='14040000-0000-4000-8000-000000000003';
const items=[{id:'item',name:'Black tea',portion_text:'300 ml',portion_grams:300,calories:0,protein_g:0,carbs_g:0,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[{nutrientId:1057,value:60,unitName:'MG',basis:'portion'}],source_ref:'14355',food_category:'Beverages'}];
function load(mocks,logger=console){const exports={},source=fs.readFileSync(new URL('../src/lib/posts/saved.ts',import.meta.url),'utf8');const output=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;vm.runInNewContext(output,{exports,console:logger,performance,require(name){if(name==='./collection-cursor')return collectionCursor;if(name==='@/lib/cancellation')return cancellationModule;if(name==='@/lib/media/store/supabase')return mediaStore;if(name in mocks)return mocks[name];throw Error('Unexpected import '+name)}});return exports;}
function fixture(repairFails=false,publicationError=null){const writes=[],filters=[];const db={from(table){let payload,kind,columns;const q={select(value){columns=value;return q},eq(k,v){filters.push([table,k,v]);return q},is(){return q},order(){return q},limit(){return q},in(){return q},delete(){kind='delete';return q},update(v){kind='update';payload=v;return q},insert(v){kind='insert';payload=v;return q},async maybeSingle(){if(kind)writes.push([table,kind,payload]);return{data:table==='posts'?{id:post,user_id:owner,caption:'Tea',status:'ready'}:table==='saved_meals'&&kind?{id}:table==='saved_meals'&&columns==='drinks'?{drinks:[]}:null,error:null}},async single(){if(kind)writes.push([table,kind,payload]);return{data:{id},error:null}},then(f){if(kind)writes.push([table,kind,payload]);return Promise.resolve({data:table==='item_nutrition'?[{post_item_id:'item',calories:0,protein_g:0,carbs_g:0,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:items[0].micronutrients,source_ref:'14355',food_category:'Beverages',record_description:'Pinned full record',record_data_type:'Foundation',resolution:{source:'selected',name:'Black tea',reference:'14355',matcherVersion:10}}]:[],error:null}).then(f)}};return q},async rpc(name,args){if(name==='saved_copy_repair_snapshot')return{data:{version:'sql-issued-unchanged',eaten_at:'2026-01-01T00:00:00Z',servings:1,items:[]},error:null};assert.equal(name,'repair_saved_copy');if(args.p_rows!==null)writes.push(['repair_rpc','commit',args]);return{data:args.p_rows!==null,error:null};}};
 const calls=[],diagnostics=[];const lib=load({'@/lib/posts/feed-photo-url':{smallFeedPhotoUrl:()=>''},'@/lib/posts/capture-failure':{CaptureFailureError},'./saved-copy-repair':{repairSavedCopy},'./copy-operation':{CopyOperationError,copyOperation:async()=>{if(publicationError)throw publicationError;calls.push('copy-committed');return post}},'@/lib/intake/drinks-from-items':{drinksFromItems:()=>[{kind:'caffeine',amount:60,ml:300,label:'Black tea',post_item_id:'item'}]},'@/lib/intake/sync-item-drinks':{syncItemDrinks:async()=>{calls.push('sync');if(repairFails)throw Object.assign(Error('scripted repair failure SECRET'),{status:503,cause:{code:'57014',details:'SECRET '+owner}})}},'@/lib/nutrition/totals':{getCurrentItems:async()=>items},'@/lib/pipeline/capture-zone':{saveCaptureZone:async()=>{},CaptureZoneConflictError:class extends Error{}},'@/lib/pipeline/results-card':{renderResultsCard:async()=>{}},'./eaten-at':{validEatenAt},'@/lib/posts/retry':{enqueueRetry:async()=>{calls.push('resync');return'queued'}}},{error:(...args)=>diagnostics.push(args)});return{db,writes,filters,calls,lib,diagnostics};}
test('save builds service snapshot from owned validated meal rows, never a session write',async()=>{
 const f=fixture();await f.lib.savePost(f.db,post,owner);const write=f.writes.find(([table,kind])=>table==='saved_meals'&&kind==='insert');assert.ok(write);const row=write[2];assert.equal(row.user_id,owner);assert.equal(row.source_post_id,post);assert.equal(row.items[0].nutrition.micronutrients[0].value,60);assert.ok(!row.drinks.some(x=>x.source==='sheet'));assert.ok(f.filters.some(x=>x.join('/')===`posts/user_id/${owner}`));
});
test('saved-copy repair commits unchecked sheet replacement atomically before deriving item drinks',async()=>{
 const f=fixture();await f.lib.logMeal(f.db,f.db,id,new Date().toISOString(),true,'UTC',id,owner);assert.ok(f.writes.some(([table,kind])=>table==='repair_rpc'&&kind==='commit'));assert.ok(!f.writes.some(([table])=>table==='intake_logs'));assert.deepEqual(f.calls,['copy-committed','sync']);
});
test('repair failure is visible and marks failed meal for existing resync instead of swallowing it',async()=>{
 const f=fixture(true);await assert.rejects(()=>f.lib.logMeal(f.db,f.db,id,new Date().toISOString(),true,'UTC',id,owner));assert.ok(f.writes.some(([table,kind,value])=>table==='posts'&&kind==='update'&&value.status==='failed'));assert.ok(f.calls.includes('resync'));
 assert.equal(f.diagnostics.length,1);
 const [message,detail]=f.diagnostics[0];
 assert.equal(message,'Saved meal copy failed');
 assert.equal(detail.stage,'intake_sync');
 assert.equal(detail.status,503);
 assert.equal(detail.upstreamStatus,503);
 assert.equal(detail.category,'57014');
 assert.ok(detail.elapsedMs>=0);
 assert.doesNotMatch(JSON.stringify(f.diagnostics),/SECRET|14040000|scripted repair failure/);
});
test('saved-copy diagnostics distinguish upstream publication and route statuses',async()=>{
 for(const upstreamStatus of [undefined,504]){
  const cause=Object.assign(new Error('private error'),{status:upstreamStatus});
  const error=Object.assign(new CopyOperationError('copySaveFailed',503),{cause});
  const f=fixture(false,error);
  await assert.rejects(()=>f.lib.logMeal(f.db,f.db,id,new Date().toISOString(),true,'UTC',id,owner),value=>value===error);
  assert.equal(f.diagnostics.length,1);
  const [,detail]=f.diagnostics[0];
  assert.equal(detail.stage,'publication');
  assert.equal(detail.status,503);
  assert.equal(detail.upstreamStatus,upstreamStatus);
 }
});
test('a missing saved-copy source preserves the existing refusal without diagnostic noise',async()=>{
 const f=fixture(),from=f.db.from;
 f.db.from=table=>{
  const query=from(table);
  if(table==='saved_meals')query.maybeSingle=async()=>({data:null,error:null,status:200});
  return query;
 };
 await assert.rejects(()=>f.lib.logMeal(f.db,f.db,id,new Date().toISOString(),true,'UTC',id,owner),error=>error.failure?.code==='route_6798c08ac231');
 assert.deepEqual(f.diagnostics,[]);
 assert.deepEqual(f.calls,[]);
});
test('queued saved-copy resync clears sheet authority before existing markReady and never resolves food again',async()=>{
 const calls=[],exports={},source=fs.readFileSync(new URL('../src/lib/worker/jobs/recompute.ts',import.meta.url),'utf8');
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:threadVmRequire(name=>{
  if(name==='@/lib/posts/saved-copy-repair')return{repairSavedCopy:async(_db,p,u,sheets)=>{assert.equal(p,post);assert.equal(u,owner);calls.push('clear')}};
  if(name==='@/i18n/nutrition')return{nutritionTranslator:()=>()=>''};
  if(name==='@/lib/pipeline/persist')return{markReady:async(p,_db,j,options)=>{calls.push('ready');assert.equal(p,post);assert.equal(j,id);assert.equal(options.notify,false);assert.equal(options.saveMeal,false)},refreshOperatorSavedMeal:async()=>calls.push('refresh')};
  if(name==='@/lib/fdc/resolve-items')return{resolveNutritionItems:()=>{throw Error('No new nutrition/model work allowed')}};
  return{};
 })});await exports.default({}, {id,post_id:post,payload:{reason:'drink_sync',saved_copy_repair:true,owner_id:owner,saved_copy_sheets:[]}});assert.deepEqual(calls,['clear','ready','refresh']);
});
test('a queued owned source retains the existing still-analysing public code',async()=>{
 const f=fixture(),base=f.db.from;f.db.from=table=>{const q=base(table);if(table==='posts')q.maybeSingle=async()=>({data:{id:post,user_id:owner,caption:'Tea',status:'queued'},error:null});return q};
 await assert.rejects(()=>f.lib.savePost(f.db,post,owner),error=>error.failure?.code==='route_c3a1756aac70'&&error.code==='42501');assert.ok(!f.writes.some(([table])=>table==='saved_meals'));
});
test('actual Try again route preserves saved-copy drink_sync repair and uses authenticated owner',async()=>{
 const exports={},captured=[],source=fs.readFileSync(new URL('../src/app/api/posts/[id]/retry/route.ts',import.meta.url),'utf8');
 const db={auth:{getUser:async()=>({data:{user:{id:owner}}})},from(){return{select(){return this},eq(){return this},async maybeSingle(){return{data:{id:post,status:'failed',analysis_initialized_at:'2026-01-01'},error:null}}}}};
 const admin={from(){return{select(){return this},eq(){return this},order(){return this},limit(){return this},async maybeSingle(){return{data:{kind:'recompute',payload:{reason:'drink_sync',saved_copy_repair:true,owner_id:'untrusted-old-owner'}},error:null}}}}};
 const mocks={'@/lib/limits/user-cap':{capUser:async()=>null},'next/server':{NextResponse:{json:(body,init)=>({body,...init})},after:()=>{}},'@/lib/supabase/server':{createClient:async()=>db},'@/lib/supabase/admin':{createAdminClient:()=>admin},'@/lib/posts/retry-kind':{retryKind:()=> 'recompute'},'@/lib/posts/retry':{enqueueRetry:async(_db,options)=>{captured.push(options);return'queued'}}};
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,Response,require:n=>{if(n==='@/lib/cancellation')return cancellationModule;assert.ok(n in mocks,n);return mocks[n]}});await exports.POST(new Request('http://localhost/api/posts/'+post+'/retry',{method:'POST'}),{params:Promise.resolve({id:post})});
 assert.equal(captured.length,1);assert.deepEqual(JSON.parse(JSON.stringify(captured[0].payload)),{reason:'drink_sync',saved_copy_repair:true,owner_id:owner,saved_copy_sheets:[]});
});

test('server snapshot preserves full nutrition metadata without narrowing held columns',async()=>{const f=fixture();await f.lib.savePost(f.db,post,owner);const row=f.writes.find(([table,kind])=>table==='saved_meals'&&kind==='insert')[2];assert.equal(row.items[0].nutrition.record_description,'Pinned full record');assert.equal(row.items[0].nutrition.record_data_type,'Foundation');assert.equal(row.items[0].nutrition.resolution.reference,'14355');assert.equal(row.items[0].nutrition.post_item_id,undefined);});
