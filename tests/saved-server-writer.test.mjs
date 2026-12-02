import {clearSavedCopySheetIntake} from '../src/lib/posts/saved-copy-repair.ts';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
import {CaptureFailureError} from '../src/lib/posts/capture-failure.ts';import {CopyOperationError} from '../src/lib/posts/copy-operation.ts';import {validEatenAt} from '../src/lib/posts/eaten-at.ts';
const id='14040000-0000-4000-8000-000000000001',post='14040000-0000-4000-8000-000000000002',owner='14040000-0000-4000-8000-000000000003';
const items=[{id:'item',name:'Black tea',portion_text:'300 ml',portion_grams:300,calories:0,protein_g:0,carbs_g:0,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[{nutrientId:1057,value:60,unitName:'MG',basis:'portion'}],source_ref:'14355',food_category:'Beverages'}];
function load(mocks){const exports={},source=fs.readFileSync(new URL('../src/lib/posts/saved.ts',import.meta.url),'utf8');const output=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;vm.runInNewContext(output,{exports,console,require(name){if(name in mocks)return mocks[name];throw Error('Unexpected import '+name)}});return exports;}
function fixture(repairFails=false){const writes=[],filters=[];const db={from(table){let payload,kind;const q={select(){return q},eq(k,v){filters.push([table,k,v]);return q},is(){return q},order(){return q},limit(){return q},in(){return q},delete(){kind='delete';return q},update(v){kind='update';payload=v;return q},insert(v){kind='insert';payload=v;return q},async maybeSingle(){if(kind)writes.push([table,kind,payload]);return{data:table==='posts'?{id:post,user_id:owner,caption:'Tea',status:'ready'}:table==='saved_meals'&&kind?{id}:null,error:null}},async single(){if(kind)writes.push([table,kind,payload]);return{data:{id},error:null}},then(f){if(kind)writes.push([table,kind,payload]);return Promise.resolve({data:[],error:null}).then(f)}};return q},async rpc(){throw Error('Session save RPC must not be used')}};
 const calls=[];const lib=load({'@/lib/posts/feed-photo-url':{smallFeedPhotoUrl:()=>''},'@/lib/posts/capture-failure':{CaptureFailureError},'./saved-copy-repair':{clearSavedCopySheetIntake},'./copy-operation':{CopyOperationError,copyOperation:async()=>{calls.push('copy-committed');return post}},'@/lib/intake/drinks-from-items':{drinksFromItems:()=>[{kind:'caffeine',amount:60,ml:300,label:'Black tea',post_item_id:'item'}],syncItemDrinks:async()=>{calls.push('sync');if(repairFails)throw Error('scripted repair failure')}},'@/lib/nutrition/totals':{getCurrentItems:async()=>items},'@/lib/pipeline/capture-zone':{saveCaptureZone:async()=>{},CaptureZoneConflictError:class extends Error{}},'@/lib/pipeline/results-card':{renderResultsCard:async()=>{}},'./eaten-at':{validEatenAt},'@/lib/posts/retry':{enqueueRetry:async()=>{calls.push('resync');return'queued'}}});return{db,writes,filters,calls,lib};}
test('save builds service snapshot from owned validated meal rows, never a session write',async()=>{
 const f=fixture();await f.lib.savePost(f.db,post,owner);const write=f.writes.find(([table,kind])=>table==='saved_meals'&&kind==='insert');assert.ok(write);const row=write[2];assert.equal(row.user_id,owner);assert.equal(row.source_post_id,post);assert.equal(row.items[0].nutrition.micronutrients[0].value,60);assert.ok(!row.drinks.some(x=>x.source==='sheet'));assert.ok(f.filters.some(x=>x.join('/')===`posts/user_id/${owner}`));
});
test('saved-copy repair removes unchecked sheet authority before deriving from nutrition',async()=>{
 const f=fixture();await f.lib.logMeal(f.db,f.db,id,new Date().toISOString(),true,'UTC',id,owner);assert.ok(f.writes.some(([table,kind])=>table==='intake_logs'&&kind==='delete'));assert.ok(f.filters.some(x=>x.join('/')==='intake_logs/source/sheet'));assert.deepEqual(f.calls,['copy-committed','sync']);
});
test('repair failure is visible and marks failed meal for existing resync instead of swallowing it',async()=>{
 const f=fixture(true);await assert.rejects(()=>f.lib.logMeal(f.db,f.db,id,new Date().toISOString(),true,'UTC',id,owner));assert.ok(f.writes.some(([table,kind,value])=>table==='posts'&&kind==='update'&&value.status==='failed'));assert.ok(f.calls.includes('resync'));
});
test('queued saved-copy resync clears sheet authority before existing markReady and never resolves food again',async()=>{
 const calls=[],exports={},source=fs.readFileSync(new URL('../src/lib/worker/jobs/recompute.ts',import.meta.url),'utf8');
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require(name){
  if(name==='@/lib/posts/saved-copy-repair')return{clearSavedCopySheetIntake:async(_db,p,u)=>{assert.equal(p,post);assert.equal(u,owner);calls.push('clear')}};
  if(name==='@/i18n/nutrition')return{nutritionTranslator:()=>()=>''};
  if(name==='@/lib/pipeline/persist')return{markReady:async(p,_db,j,options)=>{calls.push('ready');assert.equal(p,post);assert.equal(j,id);assert.equal(options.notify,false);assert.equal(options.saveMeal,false)},refreshOperatorSavedMeal:async()=>calls.push('refresh')};
  if(name==='@/lib/fdc/resolve-items')return{resolveNutritionItems:()=>{throw Error('No new nutrition/model work allowed')}};
  return{};
 }});await exports.default({}, {id,post_id:post,payload:{reason:'drink_sync',saved_copy_repair:true,owner_id:owner}});assert.deepEqual(calls,['clear','ready','refresh']);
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
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,Response,require:n=>{assert.ok(n in mocks,n);return mocks[n]}});await exports.POST(new Request('http://localhost/api/posts/'+post+'/retry',{method:'POST'}),{params:Promise.resolve({id:post})});
 assert.equal(captured.length,1);assert.deepEqual(JSON.parse(JSON.stringify(captured[0].payload)),{reason:'drink_sync',saved_copy_repair:true,owner_id:owner});
});
