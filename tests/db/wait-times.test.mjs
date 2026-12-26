// #1597: the usual time and a report's own time, against a hand count. Run on the owned disposable migrated stack.
import test from 'node:test';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';import {randomUUID} from 'node:crypto';
const connection=()=>{const value=process.env.TEST_SQL_DATABASE_URL;assert.ok(value,'Disposable TEST_SQL_DATABASE_URL required');assert.equal(process.env.MFA_TEST_DISPOSABLE,'1','Disposable test stack marker required');assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(value).hostname),'Only the owned loopback disposable database');return value;};
const run=body=>execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','--dbname',connection(),'-v','ON_ERROR_STOP=1'],{input:"begin;set local statement_timeout='20s';\n"+body+'\nrollback;',encoding:'utf8',timeout:30000}).trim();
const user=randomUUID();
const start=`delete from public.jobs where kind='analyze';insert into auth.users(id) values('${user}');insert into public.profiles(id,handle) values('${user}','w_${user.slice(0,8)}');`;
/** One ready meal posted `ago`, with an analysis that finished after each number of seconds. */
const meal=(ago,seconds,{photo=true,status='ready',deleted=false}={})=>{const id=randomUUID();return `insert into public.posts(id,user_id,status,created_at,deleted_at) values('${id}','${user}','${status}',now()-interval '${ago}',${deleted?'now()':'null'});
${photo?`insert into public.post_media(post_id,storage_path,kind,position) values('${id}','${user}/${id}/0.jpg','photo',0);`:''}
${seconds.map(value=>`insert into public.jobs(post_id,kind,status,finished_at) values('${id}','analyze','finished',now()-interval '${ago}'+interval '${value} seconds');`).join('')}`;};
test('the usual time counts each meal once, to its first finished analysis, photo and typed apart',()=>{
 const photos=Array.from({length:11},(_,i)=>meal('2 days',[(i+1)*10])).join(''); // 10 to 110 seconds: middle 60, nine in ten 100
 const again=meal('3 days',[60,86400]);                                           // corrected a day later: still 60
 const typed=[5,15,25].map(value=>meal('1 day',[value],{photo:false})).join('');
 const left=meal('8 days',[9000])+meal('1 day',[9000],{status:'failed'})+meal('1 day',[9000],{deleted:true});
 const stats=JSON.parse(run(start+photos+again+typed+left+'select public.meal_wait_stats();'));
 assert.deepEqual({count:stats.photo.count,median:Math.round(stats.photo.medianMs)},{count:12,median:60000});
 assert.equal(Math.round(stats.photo.p90Ms),99000); // rank 10.9 of 12 between 90 and 100 seconds
 assert.deepEqual({count:stats.typed.count,median:Math.round(stats.typed.medianMs),p90:Math.round(stats.typed.p90Ms)},{count:3,median:15000,p90:23000});
});
test('no meals gives zero counts, never an error',()=>{
 const stats=JSON.parse(run(start+'select public.meal_wait_stats();'));assert.deepEqual([stats.photo.count,stats.typed.count],[0,0]);
});
test('only the server may ask, and there is one version of the function',()=>{
 assert.equal(run("select string_agg(p.oid::regprocedure::text||':'||has_function_privilege('anon',p.oid,'execute')||':'||has_function_privilege('authenticated',p.oid,'execute')||':'||has_function_privilege('service_role',p.oid,'execute'),',') from pg_proc p where p.proname='meal_wait_stats';"),'meal_wait_stats():false:false:true');
});
