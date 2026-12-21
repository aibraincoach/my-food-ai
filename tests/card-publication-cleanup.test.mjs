import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {DualMediaWriteFailure,isDualMediaWriteFailure} from '../src/lib/media/store/dual-write.ts';
import {isOwnedGeneratedCardPath} from '../src/lib/media/paths.ts';
import {ioError} from '../src/lib/worker/errors.ts';
const owner='11111111-1111-4111-8111-111111111111',post='22222222-2222-4222-8222-222222222222',generation='33333333-3333-4333-8333-333333333333';
const old=owner+'/'+post+'/cards/'+generation+'/card.png';
function load(file,modules,globals={}){
 const exports={},source=readFileSync(new URL('../src/lib/pipeline/'+file,import.meta.url),'utf8');
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,require:name=>{if(name in modules)return modules[name];assert.ok(file==='persist.ts','Unexpected renderer import '+name);return{};},process:{cwd:()=>'/fixture'},...globals});return exports;
}
function fixture({kind='failed',published=true,oldPath=old,uploadFails=false,publishFails=false}={}){
 const events=[],removed=[],warnings=[];
 const failure=new DualMediaWriteFailure('mirror','remove',{kind});
 const store={put:async(path,bytes,options)=>{assert.equal(options.cacheControl,'3600');events.push('put');return{error:uploadFails?failure:null};},remove:async paths=>{events.push('remove');removed.push(...paths);return{error:failure};}};
 const admin={rpc:async name=>{events.push(name);if(name==='results_card_snapshot')return{data:{user_id:owner,eaten_at:'2026-12-09',fingerprint:'fixture',items:[]},error:null};if(name==='publish_results_card')return{data:{published,old_path:oldPath},error:publishFails?failure:null};if(name==='save_ready_meal')return{error:null};throw Error('Unexpected RPC '+name);}};
 const common={'@/lib/media/store/write-server':{serviceWriteMediaStore:async()=>store,mediaDualWriteEnabled:()=>true},'./photo-mirror':{ensureMirroredPostPhotos:async()=>{}},'@/lib/worker/errors':{ioError}};
 const renderer=load('results-card.tsx',{
  ...common,'@/i18n/card':{cardTranslator:()=>()=>''},'@/i18n/nutrition':{nutritionTranslator:()=>()=>''},'./render-zone':{readStoredCardData:async()=>({})},'next/og':{ImageResponse:class{arrayBuffer(){return new ArrayBuffer(1)}}},'node:fs/promises':{readFile:async()=>new Uint8Array()},'node:path':{join:(...xs)=>xs.join('/')},'node:crypto':{randomUUID:()=> '44444444-4444-4444-8444-444444444444'},'@/components/ResultsCard':{ResultsCard:'card'},'@/lib/theme/tokens':{tokens:{card:{outputSize:1080}}},'@/lib/media/paths':{isOwnedGeneratedCardPath},'@/lib/nutrition/totals':{},'react/jsx-runtime':{jsx:()=>({})},
 },{console:{warn:(message,{path})=>warnings.push({message,path})}});
 const persist=load('persist.ts',{...common,'@/lib/media/store/dual-write':{isDualMediaWriteFailure},'./results-card':renderer,'@/lib/trace/batch':{flushJobTraces:async()=>{}},'@/lib/intake/sync-item-drinks':{syncItemDrinks:async()=>{}},'@/lib/push/send':{sendPostPush:async()=>{events.push('push');}},'@/lib/meal-groups/suggest':{suggestAfterReadyIfPhoto:async()=>{}}},{console:{error(){assert.fail('successful publication must not fall back');}}});
 return{events,removed,warnings,render:()=>renderer.renderResultsCard(admin,post,'job'),ready:()=>persist.markReady(post,admin,'job')};
}
for(const kind of ['failed','denied'])test('acknowledged card publication remains ready after obsolete-card '+kind,async()=>{
 const f=fixture({kind});assert.equal(await f.ready(),true);assert.deepEqual(f.removed,[old]);assert.equal(f.warnings.length,1);assert.equal(f.warnings[0].path,old);assert.deepEqual(f.events,['results_card_snapshot','put','publish_results_card','remove','save_ready_meal','push']);
});
test('losing card cleanup failure preserves a false publication result',async()=>{const f=fixture({published:false});assert.equal(await f.render(),false);assert.equal(f.removed.length,1);assert.notEqual(f.removed[0],old);assert.equal(f.warnings[0].path,f.removed[0]);});
for(const oldPath of ['victim/'+post+'/cards/'+generation+'/card.png',owner+'/other/cards/'+generation+'/card.png',owner+'/'+post+'/cards/../../victim/card.png'])test('publication never cleans foreign or traversing key '+oldPath,async()=>{const f=fixture({oldPath});assert.equal(await f.ready(),true);assert.deepEqual(f.removed,[]);assert.deepEqual(f.warnings,[]);});
for(const stage of ['uploadFails','publishFails'])test(stage+' still propagates before acknowledged publication',async()=>{const f=fixture({[stage]:true});await assert.rejects(f.ready(),isDualMediaWriteFailure);assert.deepEqual(f.removed,[]);assert.ok(!f.events.includes('save_ready_meal'));});
