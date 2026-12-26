// #1903: the copies fail after the analysis was saved. The retry finishes the meal and asks no model again.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {execFileSync} from 'node:child_process';
import {runJob} from '../../src/lib/worker/handlers.ts';
import {persistAnalysis} from '../../src/lib/pipeline/persist.ts';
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

// The whole story: the analysis finishes, a copy fails in the first attempt, and the second attempt publishes the meal.
const question={short:'Clarification needed',question:'Which rice is it?',options:['White','Brown']};
for(const needsInput of [null,question])test(`a copy that fails after the analysis${needsInput?' with a question':''}: saved, not ready, and finished by the retry without a model`,async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 const owner=randomUUID(),post=randomUUID(),job=randomUUID(),mode=process.env.MEDIA_WRITE_MODE;
 const admin=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 const model=new URL(process.env.MODEL_API_BASE_URL).origin,real=globalThis.fetch,asked=[];let broken=true;
 const status=()=>sql(`select status||'|'||(analysis_initialized_at is not null)||'|'||(select count(*) from current_post_items where post_id=p.id) from posts p where id='${post}'`);
 process.env.MEDIA_WRITE_MODE='dual';
 try{
  sql(`begin;insert into auth.users(id)values('${owner}');insert into profiles(id,handle)values('${owner}','copyfail_${owner.slice(0,8)}');
   insert into posts(id,user_id,caption,status,eaten_at,render_time_zone)values('${post}','${owner}','Invented rice','processing',now(),'UTC');
   insert into jobs(id,post_id,kind,status,attempts)values('${job}','${post}','analyze','running',1);
   update posts set active_job_id='${job}' where id='${post}';commit;`);
  globalThis.fetch=(input,init)=>{const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
   if(url.origin===model||url.hostname==='api.nal.usda.gov'){asked.push(url.pathname);throw Error('no provider in this test');}
   if(broken&&url.pathname.endsWith('/post_media'))return Promise.resolve(new Response('{"message":"copies unavailable"}',{status:503,headers:{'content-type':'application/json'}}));
   return real(input,init);};
  const rice={calories:130,protein_g:2,carbs_g:28,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:1,micronutrients:[],source_ref:'fdc:1'};
  const named={postId:post,regions:[],captionOnly:[{name:'Rice',portionText:'100 g',portionGrams:100,confidence:1}],needsInput,summary:'',captionScale:1};
  const attempt={id:job,post_id:post,kind:'analyze',attempts:1,payload:{},error:null};
  await assert.rejects(runJob(admin,attempt,{analyze:async()=>persistAnalysis(admin,named,[rice],job)}));
  assert.equal(status(),'processing|true|1','the foods are kept, and nobody sees the meal as ready');
  // The copies work again. The test stack has one photo store, so the retry runs with one.
  broken=false;delete process.env.MEDIA_WRITE_MODE;await runJob(admin,{...attempt,attempts:2});
  assert.deepEqual(asked,[]);assert.equal(status(),'ready|true|1');
  assert.equal(sql(`select coalesce(question->>'question','') from posts where id='${post}'`),needsInput?.question??'');
 }finally{globalThis.fetch=real;if(mode===undefined)delete process.env.MEDIA_WRITE_MODE;else process.env.MEDIA_WRITE_MODE=mode;sql(`delete from auth.users where id='${owner}'`);}
});
