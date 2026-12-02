import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import {createRequire} from 'node:module';import {spawnSync} from 'node:child_process';import {createClient} from '@supabase/supabase-js';import webpush from 'web-push';import {startFakeMeta} from '../fake-meta/server.mjs';
assert.equal(process.env.MFA_TEST_DISPOSABLE,'1','disposable stack marker required');
const endpoint=process.env.NEXT_PUBLIC_SUPABASE_URL,database=process.env.SUPABASE_DB_URL;assert.equal(new URL(endpoint).hostname,'127.0.0.1');assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(database).hostname),'disposable loopback database required');
const sql=input=>{const r=spawnSync('/usr/bin/psql',[database,'-XqAt','-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',timeout:10000});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
const owner='12231000-0000-4000-8000-000000000001',other='12231000-0000-4000-8000-000000000002',fries='12231000-0000-4000-8000-000000000003',wings='12231000-0000-4000-8000-000000000004';
const checked=r=>{assert.equal(r.error,null,JSON.stringify(r.error));return r.data;};
const answer=needs=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({nutrition_label:false,needs_input:needs,summary:'Burger.',items:needs?.short==='No food found'?[]:[{name:'Burger',portion_grams:100,portion_text:'100 g',region_index:null,confidence:1}]})}]}],usage:{input_tokens:1,output_tokens:1}});
test('real analyze and persist RPCs with scripted identify: five sitting cases and needs-reply push',async()=>{
 const responses={'spark-identify.json':answer(null)},fake=await startFakeMeta(responses),oldFetch=globalThis.fetch,oldPush=webpush.sendNotification,envNames=['MODEL_API_BASE_URL','MODEL_API_KEY','NEXT_PUBLIC_VAPID_PUBLIC_KEY','VAPID_PRIVATE_KEY','VAPID_SUBJECT'],previous=envNames.map(name=>process.env[name]);const pushed=[],posts=[];
 process.env.MODEL_API_BASE_URL=fake.baseURL;process.env.MODEL_API_KEY='offline';for(const name of envNames.slice(2))process.env[name]='fixture';
 globalThis.fetch=(input,...args)=>{const u=new URL(typeof input==='string'||input instanceof URL?input:input.url);assert.equal(u.hostname,'127.0.0.1','no external network');return oldFetch(input,...args);};webpush.sendNotification=async(_subscription,payload)=>pushed.push(JSON.parse(payload));
 const admin=createClient(endpoint,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}});
 try{
  const {analyzePost}=await import('../../src/lib/pipeline/analyze.ts');
  // Exercise real persistence/nutrition/intake/push logic and SQL; only replace
  // card-image rendering with its real readiness RPC (no Storage/browser here).
  const require=createRequire(import.meta.url),exports={};const render={renderResultsCard:async(a,id,job)=>checked(await a.rpc('mark_post_ready',{p_post_id:id,p_job_id:job??null}))===true};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../../src/lib/pipeline/persist.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,console,process,require:name=>name==='./results-card'?render:require(name.startsWith('./')?'../../src/lib/pipeline/'+name.slice(2):name)});
  sql(`insert into auth.users(id,email)values('${owner}','sitting1223-pipeline.invalid'),('${other}','sitting1223-other-pipeline.invalid');insert into profiles(id,handle)values('${owner}','sitting1223_pipeline'),('${other}','sitting1223_otherpipe');insert into posts(id,user_id,caption,eaten_at,status)values('${fries}','${owner}','French fries','2026-12-02T12:00Z','ready'),('${wings}','${owner}','Chicken wings','2026-12-02T12:05Z','ready');insert into push_subscriptions(user_id,endpoint,keys)values('${owner}','https://fcm.googleapis.com/sitting1223-fixture','{"p256dh":"${'A'.repeat(87)}","auth":"${'A'.repeat(22)}"}');`);
  const rows=[];
  for(const [index,mode]of ['known','unknown','outside','other-owner','no-food'].entries()){
   sql(`update posts set eaten_at='2026-12-02T12:00Z',user_id='${owner}'where id='${fries}';update posts set eaten_at='2026-12-02T12:05Z'where id='${wings}';`);
   if(mode==='outside')sql(`update posts set eaten_at='2026-12-02T10:00Z'where id='${fries}';`);
   if(mode==='other-owner')sql(`update posts set user_id='${other}'where id='${fries}';`);
   const id=`12231000-0000-4000-8000-${String(index+10).padStart(12,'0')}`;posts.push(id);
   sql(`insert into posts(id,user_id,caption,eaten_at,status)values('${id}','${owner}','Burger','2026-12-02T12:08Z','processing');insert into jobs(post_id,kind,status,payload)values('${id}','analyze','running','{}');`);
   const job=sql(`select id from jobs where post_id='${id}'and kind='analyze'and status='running'order by created_at limit 1;`);
   const question={question:mode==='unknown'?'Did you eat the milkshake?':'Did you eat the fries?',short:mode==='no-food'?'No food found':'Clarification needed',options:mode==='no-food'?[]:['burger',mode==='unknown'?'milkshake':'fries']};responses['spark-identify.json']=answer(question);
   const named=await analyzePost(admin,id,'',job);assert.equal(named.needsInput===null,mode==='known');assert.deepEqual(named.captionOnly.map(i=>i.name),mode==='no-food'?[]:['Burger']);
   const before=pushed.length;await exports.persistAnalysis(admin,named,[{calories:200,protein_g:10,carbs_g:20,fat_g:8,fibre_g:1,sugar_g:1,sodium_mg:100,micronutrients:[],source_ref:'123',food_category:'Meat'}],job);
   const post=checked(await admin.from('posts').select('status,question,needs_input').eq('id',id).single());const items=checked(await admin.from('current_post_items').select('name').eq('post_id',id));assert.deepEqual(items.map(i=>i.name),mode==='no-food'?[]:['Burger']);
   if(mode==='known'){assert.equal(post.question,null);assert.equal(post.status,'ready');assert.ok(pushed.slice(before).every(p=>p.title!=='Your meal needs a reply'));}
   else if(mode!=='no-food'){assert.equal(post.question.question,question.question);assert.equal(post.status,'ready');assert.ok(pushed.slice(before).some(p=>p.title==='Your meal needs a reply'));}
   else{assert.equal(post.status,'needs_input');assert.equal(post.needs_input.short,'No food found');}
   rows.push({mode,...post});
  }
  assert.equal(fake.calls.filter(c=>c.schema==='identify').length,5,'one scripted identify per meal, no added identify');
  fs.writeFileSync(process.env.MFA_SITTING_RECEIPT??'/tmp/mfa-1223-pipeline-cases.json',JSON.stringify({cases:rows,calls:fake.calls,pushes:pushed},null,2));
 }finally{
  webpush.sendNotification=oldPush;globalThis.fetch=oldFetch;envNames.forEach((name,i)=>{if(previous[i]===undefined)delete process.env[name];else process.env[name]=previous[i];});await fake.close();
  sql(`delete from posts where user_id in('${owner}','${other}');delete from profiles where id in('${owner}','${other}');delete from auth.users where id in('${owner}','${other}');`);assert.equal(sql(`select count(*)from auth.users where id in('${owner}','${other}')`),'0');
 }
});
