import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {createClient} from '@supabase/supabase-js';
import {filterQuestionFromSitting} from '../../src/lib/pipeline/sitting-question-read.ts';
assert.equal(process.env.MFA_TEST_DISPOSABLE,'1','disposable stack marker required');
const endpoint=process.env.NEXT_PUBLIC_SUPABASE_URL,database=process.env.SUPABASE_DB_URL;
assert.equal(new URL(endpoint).hostname,'127.0.0.1');assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(database).hostname),'disposable loopback database required');
const sql=input=>{const r=spawnSync('/usr/bin/psql',[database,'-XqAt','-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',timeout:10000});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
const owner='12230000-0000-4000-8000-000000000001',other='12230000-0000-4000-8000-000000000002',fries='12230000-0000-4000-8000-000000000003',wings='12230000-0000-4000-8000-000000000004',burger='12230000-0000-4000-8000-000000000005';
const requests=[];const admin=createClient(endpoint,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false},global:{fetch:async(...args)=>{requests.push(new URL(args[0]));return fetch(...args);}}});
const question={short:'Clarification needed',question:'Did you eat the fries?',options:['burger','fries','wings']};const current={postId:burger,userId:owner,eatenAt:'2026-12-02T12:08:00Z',namedFoods:['burger']};
test('actual local PostgREST: known sitting, unknown, outside-window, other owner, no-food and prior-question preservation',async()=>{
 try{
  sql(`insert into auth.users(id,email)values('${owner}','sitting1223-owner.invalid'),('${other}','sitting1223-other.invalid');insert into profiles(id,handle)values('${owner}','sitting1223_owner'),('${other}','sitting1223_other');insert into posts(id,user_id,caption,eaten_at,status)values('${fries}','${owner}','Lunch','2026-12-02T12:00Z','ready'),('${wings}','${owner}','Chicken wings','2026-12-02T12:05Z','ready'),('${burger}','${owner}','Burger','2026-12-02T12:08Z','processing');insert into post_items(post_id,name,portion_grams,source)values('${fries}','Fries',100,'user'),('${wings}','Wings',120,'user');`);
  assert.equal(await filterQuestionFromSitting(admin,current,question),null);
  const ownQuery=requests.find(u=>u.pathname.endsWith('/posts'));assert.equal(ownQuery.searchParams.get('user_id'),'eq.'+owner);assert.equal(ownQuery.searchParams.get('deleted_at'),'is.null');
  sql(`update post_items set name='French fries' where post_id='${fries}';`);
  assert.deepEqual(await filterQuestionFromSitting(admin,current,question),question);
  sql(`update post_items set name='Fries' where post_id='${fries}';`);
  const unknown={...question,options:['burger','milkshake']};assert.deepEqual(await filterQuestionFromSitting(admin,current,unknown),unknown);
  sql(`update posts set eaten_at='2026-12-02T10:00Z'where id in('${fries}','${wings}');`);assert.deepEqual(await filterQuestionFromSitting(admin,current,question),question);
  sql(`update posts set user_id='${other}',eaten_at='2026-12-02T12:00Z'where id='${fries}';`);assert.deepEqual(await filterQuestionFromSitting(admin,current,question),question);
  sql(`update posts set user_id='${owner}',deleted_at=now()where id='${fries}';`);assert.deepEqual(await filterQuestionFromSitting(admin,current,question),question);
  const noFood={...question,short:'No food found'};const before=requests.length;assert.deepEqual(await filterQuestionFromSitting(admin,current,noFood),noFood);assert.equal(requests.length,before);
  sql(`update posts set deleted_at=null,eaten_at='2026-12-02T12:00Z'where id in('${fries}','${wings}');update posts set question='${JSON.stringify(unknown)}'::jsonb where id='${wings}';`);await filterQuestionFromSitting(admin,current,question);assert.deepEqual(JSON.parse(sql(`select question from posts where id='${wings}'`)),unknown);
 }finally{
  sql(`delete from posts where id in('${fries}','${wings}','${burger}');delete from profiles where id in('${owner}','${other}');delete from auth.users where id in('${owner}','${other}');`);
  assert.equal(sql(`select count(*)from posts where id in('${fries}','${wings}','${burger}')`),'0');assert.equal(sql(`select count(*)from auth.users where id in('${owner}','${other}')`),'0');
 }
});
