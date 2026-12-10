import * as resolutionTools from '../src/lib/nutrition/resolution.ts';
import * as unavailableTools from '../src/lib/fdc/unavailable.ts';
import * as cancellation from '../src/lib/cancellation.ts';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
const owner='14040000-0000-4000-8000-000000000001',operation='14040000-0000-4000-8000-000000000002',source='14040000-0000-4000-8000-000000000003',post='14040000-0000-4000-8000-000000000004';
const binding={userId:owner,operationId:operation,sourceId:source,eatenAt:'2026-12-07T10:00:00.000Z',timeZone:'UTC'};
const snapshot=()=>({id:source,name:'Meal',source_post_id:null,items:[{name:'Coffee',portion_grams:900,portion_text:'forged',nutrition:{calories:999,micronutrients:[{nutrientId:1051,value:9999},{nutrientId:1057,value:9999},{nutrientId:1008,value:3}],source_ref:'untrusted-snapshot'}}],drinks:[{source:'sheet',label:'Coffee, cup',ml:240,amount:9999,caffeineMg:9999,kind:'water'}]});
class CopyOperationError extends Error{constructor(code,status){super(code);this.status=status;}}
function load({tile=()=>({kind:'caffeine',label:'Coffee, cup',ml:240}),facts=async()=>({nutrition:{calories:2,source_ref:'resolved-record'},caffeineMg:95}),match=()=>assert.fail('Unexpected fresh match'),read=()=>assert.fail('Unexpected canonical read'),record=()=>{throw Error('Trusted record missing');}}={}){
 const exports={},mocks={'@/lib/cancellation':cancellation,'@/lib/intake/drinks-from-items':{isDrinkItem:item=>/coffee|tea|cola|water/i.test(item.name)||['beverages','coffee','tea'].includes(item.food_category)},'./copy-operation':{CopyOperationError,copyOperationFailure:code=>{throw Object.assign(new Error('RPC refused'),{code});}},'./items':{isUuid:v=>typeof v==='string'&&/^[0-9a-f-]{36}$/.test(v)},'./saved-copy-repair':{savedTileInput:tile},'@/lib/mext/resolve':{resolveFoodReference:match},'@/lib/nutrition/resolution':resolutionTools,'@/lib/fdc/unavailable':unavailableTools,'@/lib/mext/client':{readMextFood:()=>assert.fail('Unexpected MEXT read')},'@/lib/fdc/client':{getFoodById:read},'./trusted-saved-record':{trustedSavedSheet:(_admin,input)=>facts(input),resolveSavedRecord:record,unknownSavedDrink:()=>({calories:null,micronutrients:[],source_ref:'unavailable:no_match'})}};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../src/lib/posts/resolved-saved-copy.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,structuredClone,AbortSignal,require:n=>{assert.ok(n in mocks,n);return mocks[n];}});return exports;
}
const prepared=(extra={})=>({owner_id:owner,operation_id:operation,source_id:source,eaten_at:'2026-12-07T10:00:00+00:00',render_zone:'UTC',version:'opaque-sql-version',snapshot:snapshot(),...extra});
test('resolved record replaces forged saved macros/amount/kind; original snapshot remains unchanged',async()=>{
 const s=snapshot(),original=JSON.stringify(s);const r=await load().resolveSavedCopy(s,async()=>({nutrition:{calories:2,source_ref:'record:trusted'},caffeineMg:95}));
 assert.equal(JSON.stringify(s),original);assert.deepEqual(JSON.parse(JSON.stringify(r)),{items:[{name:'Coffee',portion_grams:null,portion_text:'240 ml',resolved_drink:true,nutrition:{calories:2,source_ref:'record:trusted'}}],intake:[{source:'sheet',item_index:null,kind:'caffeine',label:'Coffee, cup',ml:240,amount:95}]});
});
test('unknown sheet clears untrusted nutrition and portion without resolver or synthetic intake',async()=>{
 const s=snapshot();const r=await load({tile:()=>null}).resolveSavedCopy(s,()=>assert.fail('resolver must not run'));
 assert.equal(r.intake.length,0);assert.equal(r.items[0].portion_text,null);assert.equal(r.items[0].portion_grams,null);assert.deepEqual(JSON.parse(JSON.stringify(r.items[0].nutrition.micronutrients)),[]);assert.equal(r.items[0].nutrition.calories,null);
});
test('ambiguous and duplicate sheet identity refuse rather than double count',async()=>{
 for(const s of [(()=>{const s=snapshot();s.items.push(structuredClone(s.items[0]));return s;})(),(()=>{const s=snapshot();s.drinks.push(structuredClone(s.drinks[0]));return s;})()])await assert.rejects(()=>load().resolveSavedCopy(s,async()=>({nutrition:{},caffeineMg:95})),/identity/);
});
test('photo/item drink publishes only callback-resolved current record, never saved amounts',async()=>{const s=snapshot();s.drinks[0].source='item';const r=await load().resolveSavedCopy(s,()=>assert.fail(),async item=>({item:{...item,nutrition:{calories:4}},intake:[{kind:'caffeine',ml:200,label:'Coffee',amount:10}]}));assert.equal(r.items[0].nutrition.calories,4);assert.equal(r.intake[0].item_index,0);assert.equal(r.intake[0].source,'item');assert.equal(r.intake[0].amount,10);});

test('omitting saved drink intents cannot make a beverage publish unchecked snapshot hydration',async()=>{const s=snapshot();s.drinks=[];await assert.rejects(()=>load().resolveSavedCopy(s,()=>assert.fail()),/missing a trusted current record/);});
test('lost-response receipt replay returns original post without source lookup or resolver/publication',async()=>{
 const lib=load({facts:()=>assert.fail('no resolution on replay')});assert.equal(await lib.publishResolvedSavedCopy({rpc:async()=>({data:prepared({post_id:post,snapshot:undefined}),error:null})},{rpc:()=>assert.fail('no new publication')},binding),post);
});
for(const [name,changed] of [['owner',{owner_id:post}],['operation',{operation_id:post}],['source',{source_id:post}],['time',{eaten_at:'2026-12-07T10:01:00Z'}],['zone',{render_zone:'Asia/Tokyo'}]])test(`preparation ${name} substitution fails before service publication`,async()=>{
 await assert.rejects(()=>load().publishResolvedSavedCopy({rpc:async()=>({data:prepared(changed),error:null})},{rpc:()=>assert.fail('no admin')},binding),e=>e.status===503);
});
test('resolver failure creates no post or receipt; no post-commit repair is attempted',async()=>{await assert.rejects(()=>load({facts:async()=>{throw Error('unavailable');}}).publishResolvedSavedCopy({rpc:async()=>({data:prepared(),error:null})},{rpc:()=>assert.fail('no commit')},binding),e=>e.status===503);});
for(const code of ['PT410','PT409','42501'])test(`prepare ${code} fence prevents resolution/publication`,async()=>{await assert.rejects(()=>load({facts:()=>assert.fail()}).publishResolvedSavedCopy({rpc:async()=>({data:null,error:{code}})},{rpc:()=>assert.fail()},binding),e=>e.code===code);});
test('service publication has exact owner/operation/snapshot binding and resolved values only',async()=>{
 let count=0;const admin={rpc:async(name,args)=>{count++;assert.equal(name,'publish_resolved_saved_copy_operation');assert.equal(args.p_user_id,owner);assert.equal(args.p_operation_id,operation);assert.equal(args.p_source_id,source);assert.equal(args.p_snapshot.source_post_id,null);assert.equal(args.p_version,'opaque-sql-version');assert.equal(args.p_items[0].resolved_drink,true);assert.equal(args.p_items[0].nutrition.source_ref,'resolved-record');assert.equal(args.p_intake[0].amount,95);return{data:post,error:null};}};
 assert.equal(await load().publishResolvedSavedCopy({rpc:async()=>({data:prepared(),error:null})},admin,binding),post);assert.equal(count,1);
});
test('publication cancellation/snapshot race remains an error instead of retrying with stale facts',async()=>{let n=0;await assert.rejects(()=>load().publishResolvedSavedCopy({rpc:async()=>({data:prepared(),error:null})},{rpc:async()=>{n++;return{data:null,error:{code:'PT409'}};}},binding),e=>e.code==='PT409');assert.equal(n,1);});
test('SQL contract keeps old receipt locks/cancel bookkeeping, service-only facts, and closes old saved entrypoints',()=>{
 const sql=fs.readFileSync(new URL('../supabase/migrations/0122_shared_nutrition_writer.sql',import.meta.url),'utf8');
 const publish=sql.split('as $publish$')[1].split('end $publish$')[0];
 assert.ok(publish.indexOf('if receipt.cancelled')<publish.indexOf('p_version is distinct'));
 assert.match(publish,/auth.role\(\) is distinct from 'service_role'/);assert.match(publish,/copy-operation:/);assert.match(publish,/public.store_item_nutrition\(/);assert.doesNotMatch(publish,/insert into public.item_nutrition|set_config|auth.uid\(|jobs|v_saved.drinks/);
 assert.match(publish,/p_version is distinct from md5/);assert.match(publish,/row:=s.items->item_index/);assert.match(publish,/last_logged.*\n values[\s\S]*'before',logged_before,'after',logged_after/);
 assert.match(sql,/grant execute on function public.publish_resolved_saved_copy_operation[^;]+ to service_role;/);assert.doesNotMatch(sql,/grant execute on function public.publish_resolved_saved_copy_operation[^;]+ to authenticated/);
 assert.equal((sql.match(/if p_saved then raise exception 'Saved copy requires trusted resolution'/g)||[]).length,2);
 assert.match(sql,/drop function public.copy_owned_saved_meal/);assert.match(sql,/drop function public.log_saved_meal/);
 const prepare=sql.split('as $prepare$')[1].split('end $prepare$')[0];assert.doesNotMatch(prepare,/p_items|p_nutrition|p_intake/);assert.match(prepare,/user_id=owner_id/);
});

test('non-English item intent or snapshot beverage category cannot bypass trusted current resolution',async()=>{for(const intent of [true,false]){const s=snapshot();s.items[0].name='飲み物';s.items[0].nutrition.food_category='beverages';s.drinks=intent?[{source:'item',item_name:'飲み物'}]:[];await assert.rejects(()=>load().resolveSavedCopy(s,()=>assert.fail()),/trusted current record/);}});

test('sheet and item intent cannot count the same saved drink twice in either order',async()=>{for(const reverse of [false,true]){const s=snapshot();s.drinks.push({source:'item',item_name:'Coffee'});if(reverse)s.drinks.reverse();await assert.rejects(()=>load().resolveSavedCopy(s,async()=>({nutrition:{},caffeineMg:95}),async()=>assert.fail()),/identity/);}});

test('legacy saved cutover fence projects503 rather than a misleading capture-zone409',()=>{
 const sql=fs.readFileSync(new URL('../supabase/migrations/0122_shared_nutrition_writer.sql',import.meta.url),'utf8');assert.equal((sql.match(/Saved copy requires trusted resolution' using errcode='PT503'/g)||[]).length,2);
 const exports={};class Failure extends Error{};vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../src/lib/posts/copy-operation.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:n=>n==='@/lib/posts/capture-failure'?{CaptureFailureError:Failure}:n==='./items'?{isUuid:()=>true}:{validEatenAt:()=>null}});assert.throws(()=>exports.copyOperationFailure('PT503'),e=>e.status===503);assert.throws(()=>exports.copyOperationFailure('PT409'),e=>e.status===409);
});

test('physically deleted source item drink runs current selection and full detail; saved identity/macros never become authority',async()=>{
 const s=snapshot();s.source_post_id=null;s.drinks=[{source:'item',item_name:'Coffee',ml:9999,amount:9999}];s.items[0].nutrition.source_ref='666';
 const food={fdcId:171890,description:'Current selected coffee',dataType:'SR Legacy',declaredPortions:[]},resolution={source:'selected',name:'Coffee',reference:'171890'},calls=[];
 const lib=load({match:async(_admin,name,context)=>{calls.push('match');assert.equal(name,'Coffee');assert.equal(context.kind,'usda-only');return{reference:{source:'usda',food},unavailable:null,resolution};},read:async(_admin,id,_signal,options)=>{calls.push('detail');assert.equal(id,171890);assert.equal(options.requireDeclaredPortions,true);return food;},record:async(item,sources,read)=>{calls.push('resolve');assert.equal(sources[0].source_ref,'171890');assert.equal(sources[0].record_description,food.description);assert.equal((await read(171890)).fdcId,171890);return{item:{...item,nutrition:{calories:2}},intake:[{kind:'caffeine',ml:240,label:'Coffee',amount:95}]};}});
 let publication;const result=await lib.publishResolvedSavedCopy({rpc:async()=>({data:prepared({snapshot:s,record_sources:[]}),error:null})},{rpc:async(_name,args)=>(publication=args,{data:post,error:null})},binding);assert.equal(result,post);assert.deepEqual(calls,['match','detail','resolve']);assert.equal(publication.p_items[0].nutrition.calories,2);assert.equal(publication.p_items[0].resolved_drink,true);assert.equal(publication.p_intake[0].amount,95);
});
const retainedSource=()=>({id:'owned',name:'Coffee',source_ref:'123',record_description:'Canonical coffee',record_data_type:'SR Legacy',food_category:'coffee',resolution:resolutionTools.selectedResolution('Coffee','123')});
function itemPrepared(sources){const s=snapshot();s.source_post_id=post;s.drinks=[{source:'item',item_name:'Coffee',amount:9999,ml:9999}];s.items[0].nutrition.source_ref='666';return prepared({snapshot:s,record_sources:sources});}
for(const state of ['stale','missing certificate','missing record pair'])test(state+' owned authority uses current selection without saved or stale reference authority',async()=>{
 const old={...retainedSource(),source_ref:'666',resolution:{...resolutionTools.selectedResolution('Coffee','666'),matcherVersion:'saved-copy-fixture'}};
 if(state==='missing certificate')old.resolution=null;
 if(state==='missing record pair'){old.source_ref='123';old.resolution=resolutionTools.selectedResolution('Coffee','123');old.record_description=null;old.record_data_type=null;}
 const food={fdcId:123,description:'Canonical coffee',dataType:'SR Legacy',foodNutrients:[]},events=[];let publication;
 const lib=load({match:async(_db,name,context)=>{events.push('fresh');assert.equal(name,'Coffee');assert.equal(context.kind,'usda-only');return{reference:{source:'usda',food},unavailable:null,resolution:resolutionTools.selectedResolution(name,'123')};},read:async(_db,id)=>{events.push('detail');assert.equal(id,123,'stale or forged666 must never select a detail lookup');return food;},record:async(item,sources,read)=>{events.push('record');assert.equal(sources.length,1);assert.equal(sources[0].source_ref,'123');assert.equal(sources[0].resolution.matcherVersion,resolutionTools.selectedResolution('Coffee','123').matcherVersion);assert.equal((await read(123)).fdcId,123);return{item:{...item,nutrition:{calories:4,source_ref:'123'}},intake:[{kind:'caffeine',ml:240,label:'Coffee',amount:10}]};}});
 assert.equal(await lib.publishResolvedSavedCopy({rpc:async()=>({data:itemPrepared([old]),error:null})},{rpc:async(_name,args)=>(publication=args,{data:post,error:null})},binding),post);assert.deepEqual(events,['fresh','detail','record']);assert.equal(publication.p_items[0].nutrition.calories,4);assert.equal(publication.p_items[0].nutrition.source_ref,'123');assert.equal(publication.p_intake[0].amount,10);
});
test('valid current owned authority stays on retained identity without a new matcher',async()=>{
 const source=retainedSource(),events=[];const lib=load({match:()=>assert.fail('Current retained identity must not rematch'),read:async(_db,id)=>{events.push('detail');assert.equal(id,123);return{fdcId:id};},record:async(item,sources,read)=>{assert.equal(sources[0],source);await read(123);return{item:{...item,nutrition:{calories:4}},intake:[]};}});assert.equal(await lib.publishResolvedSavedCopy({rpc:async()=>({data:itemPrepared([source]),error:null})},{rpc:async()=>({data:post,error:null})},binding),post);assert.deepEqual(events,['detail']);
});
test('ambiguous owned sources refuse before matcher, details or service publication even when certificates are stale',async()=>{
 const source={...retainedSource(),resolution:{...retainedSource().resolution,matcherVersion:'old'}};const lib=load({match:()=>assert.fail('Ambiguity must not rematch'),read:()=>assert.fail('Ambiguity must not read'),record:()=>assert.fail('Ambiguity must not resolve')});await assert.rejects(()=>lib.publishResolvedSavedCopy({rpc:async()=>({data:itemPrepared([source,{...source,id:'second'}]),error:null})},{rpc:()=>assert.fail('Ambiguity must not publish')},binding),e=>e.status===503);
});
test('transient current detail failure refuses without fresh fallback or publication',async()=>{
 let reads=0;const lib=load({match:()=>assert.fail('Transient detail failure must not rematch'),read:async()=>{reads++;throw Error('Scripted cache IO failure');},record:async(_item,_sources,read)=>{await read(123);assert.fail('Failed detail cannot produce facts');}});await assert.rejects(()=>lib.publishResolvedSavedCopy({rpc:async()=>({data:itemPrepared([retainedSource()]),error:null})},{rpc:()=>assert.fail('Transient failure must not publish')},binding),e=>e.status===503);assert.equal(reads,1);
});
