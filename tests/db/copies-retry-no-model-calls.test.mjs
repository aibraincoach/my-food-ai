// #1903: the copies fail after the analysis was saved. The retry finishes the meal and asks no model again.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {execFileSync} from 'node:child_process';
import {runJob} from '../../src/lib/worker/handlers.ts';
import {readFileSync} from 'node:fs';
const sql=body=>execFileSync('psql',['-XqAt','--dbname',process.env.TEST_SQL_DATABASE_URL,'-v','ON_ERROR_STOP=1'],{input:body,encoding:'utf8'}).trim();
const kinds={
 analyze:{},correct:{correction_applied:true},recompute:{reason:'media_removed',removal_rebuilt:true},remainder:{remainder_applied:true},
 'recompute of saved numbers':{},
};
for(const [name,payload] of Object.entries(kinds))test(`${name}: the retry makes no model call`,async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 const kind=name.split(' ')[0],owner=randomUUID(),post=randomUUID(),job=randomUUID(),item=randomUUID();
 const admin=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 const model=new URL(process.env.MODEL_API_BASE_URL).origin,real=globalThis.fetch,asked=[];
 try{
  sql(`begin;insert into auth.users(id)values('${owner}');insert into profiles(id,handle)values('${owner}','copies_${owner.slice(0,8)}');
   insert into posts(id,user_id,caption,status,eaten_at,render_time_zone,analysis_initialized_at)values('${post}','${owner}','Invented rice','processing',now(),'UTC',now());
   insert into post_items(id,post_id,name,portion_grams,portion_text)values('${item}','${post}','Rice',100,'100 g');
   insert into item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref)values('${item}',130,2,28,0,0,0,1,'[]','fdc:1');
   insert into jobs(id,post_id,kind,status,attempts,payload)values('${job}','${post}','${kind}','running',2,'${JSON.stringify(payload)}');
   update posts set active_job_id='${job}' where id='${post}';commit;`);
  globalThis.fetch=(input,init)=>{const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);if(url.origin===model||url.hostname==='api.nal.usda.gov'){asked.push(url.pathname);throw Error('no provider in this test');}return real(input,init);};
  await runJob(admin,{id:job,post_id:post,kind,attempts:2,payload,error:null});
  assert.deepEqual(asked,[]);assert.equal(sql(`select status from posts where id='${post}'`),'ready');
 }finally{globalThis.fetch=real;sql(`delete from auth.users where id='${owner}'`);}
});

// The whole story with the real jobs, claimed and failed as the worker does it: the photo copies fail in the first
// attempt, after the model has answered. The second attempt asks no model, sends nothing twice, and ends where it should.
const fixture=JSON.parse(readFileSync(new URL('../fake-meta/fixtures/spark-identify.json',import.meta.url),'utf8'));
const answer=value=>{const response=structuredClone(fixture);for(const output of response.output)for(const text of output.content??[])if(text.type==='output_text')text.text=JSON.stringify(value);return response;};
const rice={confidence:1,name:'Rice',portion_grams:100,portion_text:'100 g',region_index:null},held={question:'What did you eat?',short:'No food found',options:[]};
const cases={
 'a normal meal':{kind:'analyze',model:{items:[rice],needs_input:null,summary:'Rice.',nutrition_label:false},first:'processing',last:'ready',pushes:[0,1]},
 'a question beside the meal':{kind:'analyze',model:{items:[rice],needs_input:{question:'Which rice is it?',short:'Clarification needed',options:['White','Brown']},summary:'Rice.',nutrition_label:false},first:'processing',last:'ready',question:'Which rice is it?',pushes:[0,1]},
 'a held question':{kind:'analyze',model:{items:[],needs_input:held,summary:'No food found.',nutrition_label:false},first:'needs_input',last:'needs_input',pushes:[1,1]},
 'a held question, with a card that can\'t be drawn':{noCard:true,kind:'analyze',model:{items:[],needs_input:held,summary:'No food found.',nutrition_label:false},first:'needs_input',last:'needs_input',pushes:[1,1]},
 'a held question answered before the retry':{kind:'analyze',answered:true,model:{items:[],needs_input:held,summary:'No food found.',nutrition_label:false},first:'needs_input',last:'ready',pushes:[1,2]},
 'a correction':{kind:'correct',model:{items:[{name:'Rice',portion_text:'100 g',portion_grams:100,region_index:0,keep:null}],reply:'Rice.',needs_input:null},first:'processing',last:'ready',pushes:[0,1]},
 'a correction that asks again':{kind:'correct',model:{items:[],reply:'No food was found.',needs_input:held},first:'needs_input',last:'needs_input',pushes:[1,1]},
 'a correction that asks again, with a card that can\'t be drawn':{noCard:true,kind:'correct',model:{items:[],reply:'No food was found.',needs_input:held},first:'needs_input',last:'needs_input',pushes:[1,1]},
};
for(const [name,wanted] of Object.entries(cases))test(`${name}: a failed copy, then the retry`,async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 const owner=randomUUID(),post=randomUUID(),job=randomUUID(),item=randomUUID(),before={...process.env};
 const admin=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 const model=new URL(process.env.MODEL_API_BASE_URL).origin,real=globalThis.fetch;let broken=true,asked=0,pushes=0;
 const status=()=>sql(`select status from posts where id='${post}'`);
 // Far ahead in priority and time, so the claim takes this job and no other.
 const claim=async()=>{const {data,error}=await admin.rpc('claim_owned_job',{p_reader_format:4,p_now:new Date(Date.now()+3600_000).toISOString()});assert.equal(error,null);assert.equal(data.id,job);return data;};
 try{
  // The second store is only named: a meal without photos sends it nothing.
  Object.assign(process.env,{MEDIA_WRITE_MODE:'dual',R2_ACCOUNT_ID:'0'.repeat(32),R2_BUCKET:'none',R2_ACCESS_KEY_ID:'none',R2_SECRET_ACCESS_KEY:'none',NEXT_PUBLIC_VAPID_PUBLIC_KEY:'test',VAPID_PRIVATE_KEY:'test',VAPID_SUBJECT:'mailto:test@example.com'});
  const correct=wanted.kind==='correct';
  sql(`begin;insert into auth.users(id)values('${owner}');insert into profiles(id,handle)values('${owner}','copyfail_${owner.slice(0,8)}');
   insert into posts(id,user_id,caption,status,eaten_at,render_time_zone,analysis_initialized_at)values('${post}','${owner}','Invented rice','queued',now(),'UTC',${correct?'now()':'null'});
   ${correct?`insert into post_items(id,post_id,name,portion_grams,portion_text)values('${item}','${post}','Rice',100,'100 g');
   insert into item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref)values('${item}',130,2,28,0,0,0,1,'[]','fdc:1');
   insert into post_comments(post_id,author,body)values('${post}','user','It was something else');`:''}
   delete from jobs where post_id='${post}';
   insert into jobs(id,post_id,kind,status,priority)values('${job}','${post}','${wanted.kind}','queued',-1000);commit;`);
  globalThis.fetch=async(input,init)=>{const request=new Request(input,init),url=new URL(request.url);
   if(url.pathname.endsWith('/push_subscriptions'))pushes++;
   if(broken&&url.pathname.endsWith('/post_media')&&url.search.includes('mirror_revision'))return new Response('{"message":"copies unavailable"}',{status:503,headers:{'content-type':'application/json'}});
   if(wanted.noCard&&url.pathname.endsWith('/rpc/results_card_snapshot'))return new Response('{"message":"no card"}',{status:500,headers:{'content-type':'application/json'}});
   if(url.hostname==='api.nal.usda.gov'){asked++;return new Response('{"totalPages":1,"foods":[]}',{headers:{'content-type':'application/json'}});}
   if(url.origin===model){asked++;const body=await request.clone().text();
    if(/"name":"(identify|correct)"/.test(body))return new Response(JSON.stringify(answer(wanted.model)),{headers:{'content-type':'application/json'}});}
   return real(request);};
  const first=await claim();
  await assert.rejects(runJob(admin,first),/Meal photo mirror state could not be read/);
  assert.ok(asked>0);const paid=asked;assert.equal(status(),wanted.first);assert.equal(pushes,wanted.pushes[0]);
  assert.equal((await admin.rpc('fail_job',{p_job_id:job,p_message:'copies unavailable',p_retriable:true})).error,null);
  if(wanted.answered)sql(`update posts set needs_input=null where id='${post}'`);
  // The copies work again. The test stack has one photo store, so the retry runs with one.
  broken=false;delete process.env.MEDIA_WRITE_MODE;await runJob(admin,await claim());
  assert.equal(asked,paid,'the retry asks no model');assert.equal(status(),wanted.last);assert.equal(pushes,wanted.pushes[1]);
  assert.equal(sql(`select coalesce(question->>'question','') from posts where id='${post}'`),wanted.question??'');
 }finally{globalThis.fetch=real;for(const key of ['MEDIA_WRITE_MODE','R2_ACCOUNT_ID','R2_BUCKET','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','NEXT_PUBLIC_VAPID_PUBLIC_KEY','VAPID_PRIVATE_KEY','VAPID_SUBJECT'])if(before[key]===undefined)delete process.env[key];else process.env[key]=before[key];
  sql(`delete from auth.users where id='${owner}'`);}
});
