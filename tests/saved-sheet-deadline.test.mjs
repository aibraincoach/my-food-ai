import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import * as drinks from '../src/lib/intake/drink-references.ts';
import * as teas from '../src/lib/intake/tea-references.ts';
import * as intake from '../src/lib/intake/intake.ts';
import * as nutrients from '../src/lib/fdc/nutrients.ts';
import * as units from '../src/lib/nutrition/units.ts';

const root=path.resolve('src'),compiled=new Map();
const ids={owner:'14040000-0000-4000-8000-000000000001',operation:'14040000-0000-4000-8000-000000000002',source:'14040000-0000-4000-8000-000000000003',post:'14040000-0000-4000-8000-000000000004'};
const binding={userId:ids.owner,operationId:ids.operation,sourceId:ids.source,eatenAt:'2026-12-07T10:00:00.000Z',timeZone:'UTC'};
const targets=new Set(['lib/posts/resolved-saved-copy.ts','lib/posts/trusted-saved-record.ts','lib/posts/saved-copy-repair.ts','lib/intake/post-drink.ts','lib/fdc/drink-volume-nutrition.ts'].map(p=>path.join(root,p)));
const unused=new Set(['@/lib/fdc/record-metadata','@/lib/nutrition/resolution','@/lib/fdc/unavailable','@/lib/pipeline/wine','@/lib/intake/cocktail-recipes','@/lib/intake/wine-label','@/lib/mext/match','@/lib/mext/nutrients','@/lib/mext/resolve','@/lib/mext/client','@/lib/posts/days','./hydration','@/lib/pipeline/results-card','@/lib/intake/drink-volume']);
function fixture({read,onScope}={}){
 const controller=new AbortController(),calls=[],logs=[],cache=new Map();let disposed=0,publication;
 const load=file=>{
  if(cache.has(file))return cache.get(file);
  const exports={};cache.set(file,exports);
  let code=compiled.get(file);if(!code){code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;compiled.set(file,code);}
  new Function('require','exports','console','structuredClone',code)(name=>{
   const target=name.startsWith('@/')?path.join(root,name.slice(2)+'.ts'):path.resolve(path.dirname(file),name+'.ts');
   if(targets.has(target))return load(target);
   if(name==='@/lib/cancellation')return {abortSignals:{scope:(parents,ms)=>{assert.deepEqual(parents,[]);assert.equal(ms,8000);onScope?.(controller);return {signal:controller.signal,dispose(){disposed++;}};}}};
   if(name==='@/lib/fdc/client'||name==='./client')return {getFoodById:async(admin,id,signal,options)=>{calls.push({admin,id,signal,options});assert.equal(signal,controller.signal);return read?read({id,signal,options,controller}):food(id);}};
   if(name==='./drink-references')return drinks;
   if(name==='./tea-references'||name==='@/lib/intake/tea-references')return teas;
   if(name==='./intake'||name==='@/lib/intake/intake')return intake;
   if(name==='@/lib/fdc/nutrients'||name==='./nutrients')return nutrients;
   if(name==='@/lib/nutrition/units')return units;
   if(name==='@/lib/intake/drinks-from-items')return {isDrinkItem:()=>false};
   if(name==='@/lib/worker/budget')return {workerDeadlineSignal:s=>s};
   if(name==='./copy-operation')return {CopyOperationError:class extends Error{constructor(code,status){super(code);this.status=status;}},copyOperationFailure:()=>assert.fail('Unexpected RPC error')};
   if(name==='./items')return {isUuid:v=>Object.values(ids).includes(v)};
   if(name==='@/lib/worker/errors')return {ApiError:class extends Error{},ioError:()=>Error('Fixture I/O failure')};
   if(unused.has(name))return {};
   throw Error('Unexpected source dependency '+name);
  },exports,{error:(...args)=>logs.push(args)},structuredClone);
  return exports;
 };
 const publisher=load(path.join(root,'lib/posts/resolved-saved-copy.ts'));
 const sheet=load(path.join(root,'lib/intake/post-drink.ts'));
 const helper=load(path.join(root,'lib/fdc/drink-volume-nutrition.ts'));
 const run=async input=>publisher.publishResolvedSavedCopy({rpc:async()=>({error:null,data:{owner_id:ids.owner,operation_id:ids.operation,source_id:ids.source,eaten_at:binding.eatenAt,render_zone:'UTC',version:'fixture',record_sources:[],snapshot:{id:ids.source,name:'Meal',source_post_id:null,items:[{name:input.label,portion_grams:999,portion_text:'forged',nutrition:{calories:9999}}],drinks:[{source:'sheet',label:input.label,ml:input.ml}]}}})},{rpc:async(name,args)=>{assert.equal(name,'publish_resolved_saved_copy_operation');publication=args;return {data:ids.post,error:null};}},binding);
 return {controller,calls,logs,run,sheet,helper,get publication(){return publication;},get disposed(){return disposed;}};
}
function food(id){
 const pin=Object.values(drinks.DRINK_REFERENCES).find(p=>p.fdcId===id)??Object.values(teas.TEA_REFERENCES).find(p=>p.fdcId===id);assert.ok(pin);
 return {fdcId:id,description:pin.description,dataType:'SR Legacy',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:100},{nutrientId:1057,nutrientName:'Caffeine',unitName:'MG',value:pin.caffeinePer100g}],...(pin.portion?{declaredPortions:[pin.portion]}:{})};
}
const cases=[{tile:0},{tile:1},{tile:2},{tile:3},{tile:3,tea_id:'tea-green'},{tile:3,tea_id:'tea-oolong'},{tile:4},{tile:5}];
for(const body of cases){
 const label=body.tea_id??intake.DRINK_TILES[body.tile].id;
 test(label+' shares the8s publication signal and preserves pinned nutrition',async()=>{
  const f=fixture(),input=f.sheet.parseDrinkInput(body);assert.ok(input);assert.equal(await f.run(input),ids.post);assert.equal(f.disposed,1);
  assert.equal(f.calls.length,input.kind==='water'?0:1);assert.ok(f.calls.every(call=>call.signal===f.controller.signal));
  const published=f.publication;assert.equal(published.p_items[0].portion_text,`${input.ml} ml`);assert.equal(published.p_intake[0].ml,input.ml);
  const expected=input.id.startsWith('tea-')?teas.teaCaffeine(input.id,input.ml):input.kind==='water'?0:drinks.drinkReferenceCaffeine(input.id,input.ml);
  assert.equal(published.p_intake[0].amount,expected===0?input.ml:Math.round(expected));assert.deepEqual(f.logs,[]);
 });
 test(label+' refuses an expired shared deadline without publication',async()=>{
  const f=fixture({onScope:c=>c.abort(new DOMException('private deadline detail','TimeoutError'))}),input=f.sheet.parseDrinkInput(body);
  await assert.rejects(()=>f.run(input),e=>e.status===503);assert.equal(f.publication,undefined);assert.equal(f.calls.length,0);assert.equal(f.disposed,1);
  assert.deepEqual(f.logs,[['Saved copy resolution failed.',{reason:'deadline'}]]);
 });
 if(![0,5].includes(body.tile))test(label+' abort cancels a pending upstream read and never publishes',async()=>{
  let entered;const started=new Promise(r=>{entered=r;});
  const f=fixture({read:({signal})=>new Promise((_,reject)=>{signal.addEventListener('abort',()=>reject(signal.reason),{once:true});entered();})}),input=f.sheet.parseDrinkInput(body),pending=f.run(input);
  await started;f.controller.abort(new DOMException('private provider context','TimeoutError'));await assert.rejects(()=>pending,e=>e.status===503);
  assert.equal(f.publication,undefined);assert.equal(f.disposed,1);assert.deepEqual(f.logs,[['Saved copy resolution failed.',{reason:'deadline'}]]);
 });
}
test('nested declared-portion detail lookup receives and observes the same shared signal',async()=>{
 let entered;const started=new Promise(r=>{entered=r;});const f=fixture({read:({signal})=>new Promise((_,reject)=>{signal.addEventListener('abort',()=>reject(signal.reason),{once:true});entered();})});
 const summary={...food(drinks.DRINK_REFERENCES.coffee.fdcId)};delete summary.declaredPortions;
 const pending=f.helper.resolveDrinkVolumeNutrition({},summary,240,null,f.controller.signal);await started;const reason=new DOMException('fixture cancellation','AbortError');f.controller.abort(reason);
 await assert.rejects(()=>pending,e=>e===reason);assert.equal(f.calls.length,1);assert.equal(f.calls[0].options.requireDeclaredPortions,true);
});
test('aborted successful dependency completion still cannot publish',async()=>{
 const f=fixture({read:({id,controller})=>{controller.abort();return food(id);}});await assert.rejects(()=>f.run(f.sheet.parseDrinkInput({tile:1})),e=>e.status===503);assert.equal(f.publication,undefined);
});
test('safe resolution diagnostic excludes upstream error text and saved/private payload',async()=>{
 const f=fixture({read:()=>{throw Error('private-fdc-key-and-food-name');}});await assert.rejects(()=>f.run(f.sheet.parseDrinkInput({tile:1})),e=>e.status===503);
 assert.deepEqual(f.logs,[['Saved copy resolution failed.',{reason:'refused'}]]);assert.equal(f.publication,undefined);assert.equal(f.disposed,1);
});
