// #1903: the copies fail after the analysis was saved. The retry finishes the meal and asks no model again.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {execFileSync} from 'node:child_process';
import {runJob} from '../../src/lib/worker/handlers.ts';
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
