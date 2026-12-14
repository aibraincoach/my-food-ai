import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {createTranslator} from 'next-intl';
const {default:correct}=await import('../src/lib/worker/jobs/correct.ts');
const {drainOnce}=await import('../src/lib/worker/drain.ts');
const {failureMessageKey}=await import('../src/lib/worker/failure-message.ts');
function fixture(scenario,attempts=1){const rpcs=[],updates=[],filters=[];
 const item={id:'item',name:'Rice',portion_text:'100 g',portion_grams:100,source:'model',box:null,mask_path:null,not_eaten_grams:null};
 const nutrition={post_item_id:'item',calories:100,protein_g:1,carbs_g:20,fat_g:1,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[],source_ref:'77',food_category:'Rice'};
 const job={id:'job',post_id:'post',kind:'correct',status:'running',payload:{},attempts};
 const db={from(table){let cursor=false;const q={select(){return q},eq(k,v){filters.push([table,k,v]);return q},is(){return q},order(){return q},limit(){return q},in(){return q},or(){cursor=true;return q},abortSignal(){return q},update(v){updates.push([table,v]);return q},insert(){return q},async single(){return{data:{caption:'Rice'},error:null}},async maybeSingle(){return{data:table==='posts'?{analysis_initialized_at:'2026-01-01',user_id:'owner'}:table==='jobs'?(scenario==='snapshot'?null:{id:'job'}):null,error:null}},then(fn){return Promise.resolve({data:table==='current_post_items'?[item]:table==='item_nutrition'?[nutrition]:table==='jobs'&&!cursor&&scenario==='history'?[{id:'prior-job',created_at:'2026-01-02',payload:{correction_through:'missing'}}]:table==='post_comments'&&!cursor&&scenario!=='concurrency'&&scenario!=='fenced'?[{id:'comment',author:'user',body:'different rice',created_at:'2026-01-02'}]:[],error:null}).then(fn)}};return q},rpc(name,args){if(name==='anonymous_model_identity')return{abortSignal:async()=>({data:false,error:null})};rpcs.push([name,args]);if(name==='claim_owned_job')return{data:job,error:null};if(name==='complete_empty_correction'&&scenario==='fenced')return{data:null,error:{code:'PT409',message:'job no longer owns meal'},status:409};return{data:false,error:null,status:200}}};return{db,rpcs,updates,filters};}
for(const [scenario,reason] of [['concurrency','A correction arrived while completing this attempt.'],['snapshot','Correction snapshot could not be saved.'],['history','Correction history changed while loading.']])for(const attempts of [1,3])test(`${scenario} actual trigger keeps local reason, public copy and retry/fencing at attempt${attempts}`,async()=>{
 const f=fixture(scenario,attempts),original=fetch;globalThis.fetch=async()=>{throw Error('No model request before these local failures')};
 try{assert.deepEqual(await drainOnce(f.db,{correct}),{processed:1,failed:true})}finally{globalThis.fetch=original}
 const failure=f.rpcs.find(([name])=>name==='fail_job')[1];assert.equal(failure.p_message,'correction: '+reason);assert.equal(failure.p_retriable,true);assert.equal(failure.p_job_id,'job');
 for(const locale of ['en','ja']){const m=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));const t=createTranslator({locale,messages:m});assert.equal(failureMessageKey(failure.p_message),'capture.error_addfb9998f48');assert.equal(t(failureMessageKey(failure.p_message)),locale==='en'?'The correction could not be saved.':'修正内容を保存できませんでした。')}
 assert.ok(!f.rpcs.some(([name])=>/persist_|mark_post_ready/.test(name)));
 if(scenario==='snapshot'){assert.ok(f.filters.some(x=>x.join('/')==='jobs/status/running'));assert.ok(f.filters.some(x=>x.join('/')==='jobs/id/job'))}
 else if(scenario==='concurrency')assert.deepEqual(f.rpcs.find(([name])=>name==='complete_empty_correction')[1],{p_post_id:'post',p_job_id:'job'});
});
test('genuine model refusal keeps the analysis-refused reason and public message',async()=>{
 const f=fixture('refusal'),original=fetch;globalThis.fetch=async(input,init)=>{if(new URL(input).hostname==='trace.invalid')return new Response(null,{status:201});assert.equal(JSON.parse(init.body).text.format.name,'correct');return Response.json({status:'completed',output:[{type:'message',content:[{type:'refusal',refusal:'scripted refusal'}]}],usage:{input_tokens:1,output_tokens:1}})};
 try{await drainOnce(f.db,{correct})}finally{globalThis.fetch=original}
 const failure=f.rpcs.find(([n])=>n==='fail_job')[1];assert.equal(failure.p_message,'meta: analysis request failed.');assert.equal(failureMessageKey(failure.p_message),'failureAnalysisRefused');assert.equal(failure.p_retriable,true);
});
test('a superseded-job fence is still finished without fail_job or losing successor ownership',async()=>{
 const f=fixture('fenced');assert.deepEqual(await drainOnce(f.db,{correct}),{processed:1,failed:false});assert.ok(!f.rpcs.some(([n])=>n==='fail_job'));assert.ok(f.updates.some(([table,value])=>table==='jobs'&&value.status==='finished'&&value.error==='Superseded by newer meal work'));
});

test('a screen-only recompute does no meal work; runJob screens the pending photos after it',async()=>{
 const {default:recompute}=await import('../src/lib/worker/jobs/recompute.ts');
 const calls=[];const db=new Proxy({},{get:(_,name)=>(...args)=>{calls.push(name);throw Error('no meal work expected');}});
 await recompute(db,{id:'job',post_id:'post',kind:'recompute',payload:{reason:'photo_screen'}});
 assert.deepEqual(calls,[]);
 const source=(await import('node:fs')).readFileSync(new URL('../src/lib/worker/handlers.ts',import.meta.url),'utf8');
 assert.match(source,/\['analyze','correct','recompute','remainder'\]\.includes\(job\.kind\)/,'recompute jobs run under photo screening');
});
