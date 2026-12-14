import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {execFileSync} from 'node:child_process';
import {LAST_SKIP} from '../tools/photo-screen-backfill.mjs';
const database=process.env.TEST_SQL_DATABASE_URL;
const local=process.env.MFA_TEST_DISPOSABLE==='1'&&database&&['127.0.0.1','localhost'].includes(new URL(database).hostname);
// #1689 backfill: historical photos stay visible until a verdict exists, new
// uploads still fail closed, chunks queue one successor and reruns skip verdicts.
test('backfill rows hold only on a flagged verdict while upload rows fail closed',{skip:!local},()=>{
 const poster=randomUUID(),upload=randomUUID(),clear=randomUUID(),flagged=randomUUID(),gone=randomUUID(),skipped=randomUUID();
 const mUpload=randomUUID(),mClear=randomUUID(),mFlagged=randomUUID(),mGone=randomUUID(),mSkipped=randomUUID(),job=randomUUID(),mealJob=randomUUID(),unsure=randomUUID(),mUnsure=randomUUID(),nodig=randomUUID(),mNodig=randomUUID(),hist=randomUUID(),mHist=randomUUID(),histJob=randomUUID();
 const sql=`begin;set local statement_timeout='10s';set local lock_timeout='1s';
 insert into auth.users(id)values('${poster}');
 insert into public.profiles(id,handle,role)values('${poster}','backfill_${poster.slice(0,8)}','user');
 insert into public.posts(id,user_id,status,visibility,created_at)values
  ('${upload}','${poster}','ready','everyone','2000-01-01 00:00:00+00'),('${clear}','${poster}','ready','everyone','2000-01-01 00:00:01+00'),
  ('${flagged}','${poster}','ready','everyone','2000-01-01 00:00:02+00'),('${gone}','${poster}','ready','everyone','2000-01-01 00:00:03+00'),
  ('${skipped}','${poster}','ready','everyone','2000-01-01 00:00:04+00'),('${unsure}','${poster}','ready','everyone','2000-01-01 00:00:05+00'),('${nodig}','${poster}','ready','everyone','2000-01-01 00:00:06+00'),('${hist}','${poster}','ready','everyone','2000-01-01 00:00:07+00');
 insert into public.post_media(id,post_id,storage_path,kind,position)values
  ('${mUpload}','${upload}','${poster}/${upload}/0.jpg','photo',0),('${mClear}','${clear}','${poster}/${clear}/0.jpg','photo',0),
  ('${mFlagged}','${flagged}','${poster}/${flagged}/0.jpg','photo',0),('${mGone}','${gone}','${poster}/${gone}/0.jpg','photo',0),
  ('${mSkipped}','${skipped}','${poster}/${skipped}/0.jpg','photo',0),('${mUnsure}','${unsure}','${poster}/${unsure}/0.jpg','photo',0),('${mNodig}','${nodig}','${poster}/${nodig}/0.jpg','photo',0),('${mHist}','${hist}','${poster}/${hist}/0.jpg','photo',0);
 -- Photos current before 0137 have no screening row.
 delete from public.post_photo_screens where media_id in('${mClear}','${mFlagged}','${mGone}','${mSkipped}','${mUnsure}','${mNodig}','${mHist}');
 update public.posts set deleted_at=now() where id='${gone}';
 insert into public.jobs(id,post_id,kind,status,payload)values('${job}',null,'photo_screen_backfill','running','{}'),
  ('${mealJob}','${upload}','analyze','running','{"post_ownership":true}'),('${histJob}','${hist}','analyze','running','{"post_ownership":true}');
 update public.posts set active_job_id='${mealJob}' where id='${upload}';
 update public.posts set active_job_id='${histJob}' where id='${hist}';
 do $proof$declare chunk uuid[];again uuid[];gen uuid;genAgain uuid;snapshot jsonb;queued uuid;successor jsonb;begin
 if public.photo_screen_allows('${upload}',null)then raise exception 'Upload row without a verdict did not hold';end if;
 select array_agg(media_id order by media_id) into chunk from public.admit_photo_screen_backfill('${job}',10,array['${mSkipped}']::uuid[])
  where media_id in('${mUpload}','${mClear}','${mFlagged}','${mGone}','${mSkipped}');
 if chunk is distinct from(select array_agg(x order by x) from unnest(array['${mClear}','${mFlagged}']::uuid[])x)then
  raise exception 'Chunk chose %',chunk;end if;
 if(select count(*) from public.post_photo_screens where media_id in('${mClear}','${mFlagged}') and origin='backfill' and verdict='pending')<>2
  then raise exception 'Backfill rows not admitted';end if;
 if exists(select 1 from public.post_photo_screens where media_id in('${mGone}','${mSkipped}'))then raise exception 'Deleted or skipped photo admitted';end if;
 if not public.photo_screen_allows('${clear}',null)or not public.photo_screen_allows('${flagged}',null)then
  raise exception 'Backfill row without a verdict held';end if;
 if public.read_photo_screen('${clear}','${mClear}',null)<>'{"mode":"legacy"}'::jsonb then raise exception 'Unscreened backfill photo not served as before';end if;
 select generation into gen from public.post_photo_screens where media_id='${mClear}';
 select array_agg(media_id order by media_id) into again from public.admit_photo_screen_backfill('${job}',10,array['${mSkipped}']::uuid[])
  where media_id in('${mClear}','${mFlagged}');
 select generation into genAgain from public.post_photo_screens where media_id='${mClear}';
 if again is distinct from chunk or gen<>genAgain then raise exception 'Re-admission was not idempotent';end if;
 select jsonb_build_array(jsonb_build_object('media_id','${mClear}','generation',gen,'sha256',repeat('a',64)))into snapshot;
 if not public.record_photo_screen('${clear}','${job}',snapshot,'none')then raise exception 'Backfill job could not record';end if;
 if not public.photo_screen_allows('${clear}',null)then raise exception 'Clear backfill verdict held';end if;
 if public.read_photo_screen('${clear}','${mClear}',null)->>'mode'<>'screened'then raise exception 'Screened backfill photo not digest-bound';end if;
 -- A decided historical photo never slips back to pending: a later 'unknown'
 -- or digestless 'none' (a re-screen) follows the normal rule, as for an upload.
 if not exists(select 1 from public.post_photo_screens where media_id='${mClear}' and verdict='none' and backfill_unknowns=0)then raise exception 'Clear row setup';end if;
 perform public.record_photo_screen('${clear}','${job}',jsonb_build_array(jsonb_build_object('media_id','${mClear}','generation',gen,'sha256','not-a-digest')),'none');
 if not exists(select 1 from public.post_photo_screens where media_id='${mClear}' and verdict='none' and decided_at is not null)
  then raise exception 'Cleared historical photo slipped back to pending on a digestless none';end if;
 perform public.record_photo_screen('${clear}','${job}',snapshot,'unknown');
 if not exists(select 1 from public.post_photo_screens where media_id='${mClear}' and verdict='unknown' and source_sha256=repeat('a',64) and decided_at is not null)
  or public.photo_screen_allows('${clear}',null)
  then raise exception 'Cleared historical photo slipped back to pending on unknown';end if;
 perform public.record_photo_screen('${clear}','${job}',snapshot,'none');
 select jsonb_build_array(jsonb_build_object('media_id','${mFlagged}','generation',generation,'sha256',repeat('b',64)))into snapshot
  from public.post_photo_screens where media_id='${mFlagged}';
 perform public.record_photo_screen('${flagged}','${job}',snapshot,'nudity');
 if public.photo_screen_allows('${flagged}',null)then raise exception 'Flagged backfill verdict did not hold';end if;
 if not public.photo_screen_allows('${flagged}','${poster}')then raise exception 'Poster lost their own held meal';end if;
 if exists(select 1 from public.admit_photo_screen_backfill('${job}',10,'{}') where media_id in('${mClear}','${mFlagged}'))then
  raise exception 'Rerun chose photos with a verdict';end if;
 -- The backfill job may not decide a new upload's screen.
 select jsonb_build_array(jsonb_build_object('media_id','${mUpload}','generation',generation,'sha256',repeat('c',64)))into snapshot
  from public.post_photo_screens where media_id='${mUpload}';
 if public.record_photo_screen('${upload}','${job}',snapshot,'none')then raise exception 'Backfill job decided an upload row';end if;
 if public.photo_screen_allows('${upload}',null)then raise exception 'Upload released by backfill job';end if;
 -- Planner 21:50Z: a new upload's first 'unknown' holds; a historical photo's
 -- first 'unknown' stays pending (not held) for one retry, the second holds.
 if not public.record_photo_screen('${upload}','${mealJob}',snapshot,'unknown')then raise exception 'Meal job could not record';end if;
 if public.photo_screen_allows('${upload}',null)or not exists(select 1 from public.post_photo_screens where media_id='${mUpload}' and verdict='unknown' and backfill_unknowns=0)
  then raise exception 'Upload first unknown did not hold';end if;
 if not exists(select 1 from public.admit_photo_screen_backfill('${job}',10,'{}') where media_id='${mUnsure}')then raise exception 'Unsure photo not admitted';end if;
 select jsonb_build_array(jsonb_build_object('media_id','${mUnsure}','generation',generation,'sha256',repeat('d',64)))into snapshot
  from public.post_photo_screens where media_id='${mUnsure}';
 perform public.record_photo_screen('${unsure}','${job}',snapshot,'not-a-verdict');
 if not public.photo_screen_allows('${unsure}',null)
  or not exists(select 1 from public.post_photo_screens where media_id='${mUnsure}' and verdict='pending' and backfill_unknowns=1 and source_sha256 is null and decided_at is null)
  then raise exception 'First backfill unknown held or was not counted';end if;
 if public.read_photo_screen('${unsure}','${mUnsure}',null)<>'{"mode":"legacy"}'::jsonb then raise exception 'Retry-pending photo not served as before';end if;
 if not exists(select 1 from public.admit_photo_screen_backfill('${job}',10,'{}') where media_id='${mUnsure}')then raise exception 'Retry-pending photo not chosen again';end if;
 perform public.record_photo_screen('${unsure}','${job}',snapshot,'unknown');
 if public.photo_screen_allows('${unsure}',null)
  or not exists(select 1 from public.post_photo_screens where media_id='${mUnsure}' and verdict='unknown' and backfill_unknowns=1 and source_sha256=repeat('d',64))
  then raise exception 'Second backfill unknown did not hold';end if;
 if exists(select 1 from public.admit_photo_screen_backfill('${job}',10,'{}') where media_id='${mUnsure}')then raise exception 'Held unknown chosen again';end if;
 -- Perplexity (6a71f359): a clean verdict with no valid digest binds no bytes,
 -- so the photo stays pending: unscreened, not held, served as before.
 if not exists(select 1 from public.admit_photo_screen_backfill('${job}',10,'{}') where media_id='${mNodig}')then raise exception 'No-digest photo not admitted';end if;
 select jsonb_build_array(jsonb_build_object('media_id','${mNodig}','generation',generation,'sha256','not-a-digest'))into snapshot
  from public.post_photo_screens where media_id='${mNodig}';
 perform public.record_photo_screen('${nodig}','${job}',snapshot,'none');
 if not exists(select 1 from public.post_photo_screens where media_id='${mNodig}' and verdict='pending' and source_sha256 is null and decided_at is null)
  or not public.photo_screen_allows('${nodig}',null) or public.read_photo_screen('${nodig}','${mNodig}',null)<>'{"mode":"legacy"}'::jsonb
  then raise exception 'No-digest clear verdict read as screened';end if;
 -- A meal job that screens a historical photo (a re-analysis) gets the same
 -- outcome as the backfill job: the rules follow the row's origin, not the job.
 if not exists(select 1 from public.admit_photo_screen_backfill('${job}',10,'{}') where media_id='${mHist}')then raise exception 'Historical photo not admitted';end if;
 select jsonb_build_array(jsonb_build_object('media_id','${mHist}','generation',generation,'sha256',repeat('e',64)))into snapshot
  from public.post_photo_screens where media_id='${mHist}';
 if not public.record_photo_screen('${hist}','${histJob}',snapshot,'unknown')then raise exception 'Meal job could not record a historical photo';end if;
 if not public.photo_screen_allows('${hist}',null)
  or not exists(select 1 from public.post_photo_screens where media_id='${mHist}' and origin='backfill' and verdict='pending' and backfill_unknowns=1)
  then raise exception 'Meal job did not give a historical first unknown its retry';end if;
 -- New bytes on a screened historical photo are a new upload again.
 update public.post_media set storage_path='${poster}/${clear}/1.jpg' where id='${mClear}';
 if public.photo_screen_allows('${clear}',null)or not exists(select 1 from public.post_photo_screens where media_id='${mClear}' and origin='upload')
  then raise exception 'Replaced historical photo did not fail closed';end if;
 -- One job at a time: a start is refused while a chunk runs; a chunk queues one successor.
 if public.enqueue_photo_screen_backfill(null,'{}'::jsonb,true,0) is not null then raise exception 'Second run started';end if;
 queued:=public.enqueue_photo_screen_backfill('${job}','{"consecutive_failures":0}'::jsonb,true,60);
 if queued is null then raise exception 'Successor not queued';end if;
 select j.payload into successor from public.jobs j where j.id=queued and j.kind='photo_screen_backfill' and j.status='queued' and j.priority=300 and j.post_id is null;
 if successor->'progress'<>'{"consecutive_failures":0}'::jsonb then raise exception 'Successor payload %',successor;end if;
 if(select payload->'result' from public.jobs where id='${job}')<>'{"consecutive_failures":0}'::jsonb then raise exception 'Chunk result not kept';end if;
 if public.enqueue_photo_screen_backfill('${job}','{}'::jsonb,true,60) is not null then raise exception 'Chunk queued a second successor';end if;
 if(select count(*) from public.jobs where kind='photo_screen_backfill' and status='queued')<>1 then raise exception 'Not exactly one successor';end if;
 delete from public.jobs where id=queued;
 if public.enqueue_photo_screen_backfill('${job}','{"stopped":"consecutive_model_failures"}'::jsonb,false,60) is not null
  or exists(select 1 from public.jobs where kind='photo_screen_backfill' and status='queued')then raise exception 'Stopped run continued';end if;
 if(public.photo_screen_backfill_counts()->'verdicts'->>'nudity')::int<1 then raise exception 'Counts missing flagged verdict';end if;
 -- Perplexity (6a71f359): a live chunk blocks a restart; a dead one (running
 -- past 10 minutes, nothing reaps it) is closed as an error and does not.
 update public.jobs set started_at=now() where id='${job}';
 if public.enqueue_photo_screen_backfill(null,'{}'::jsonb,true,0) is not null then raise exception 'Restart ran beside a live chunk';end if;
 update public.jobs set started_at=now()-interval '11 minutes' where id='${job}';
 queued:=public.enqueue_photo_screen_backfill(null,'{}'::jsonb,true,0);
 if queued is null then raise exception 'A dead chunk blocked the restart';end if;
 if not exists(select 1 from public.jobs where id='${job}' and status='error' and finished_at is not null and payload->'result'->>'stale'='true')
  then raise exception 'Dead chunk not closed';end if;
 delete from public.jobs where id=queued;
 -- Perplexity (e976b23f) item 3: the stale close writes result {stale:true} with no
 -- skip list. A plain start must still carry the newest real list, using the
 -- tool's own subquery.
 insert into public.jobs(post_id,kind,priority,status,payload,finished_at)
  values(null,'photo_screen_backfill',300,'finished',jsonb_build_object('result',jsonb_build_object('skip',jsonb_build_array('${mHist}'))),now());
 if ${LAST_SKIP} is distinct from jsonb_build_array('${mHist}') then raise exception 'A stale-closed job wiped the skip list';end if;
 execute 'set local role authenticated';
 begin perform public.admit_photo_screen_backfill('${job}',10,'{}');raise exception 'Client admitted backfill';exception when insufficient_privilege then null;end;
 begin perform public.enqueue_photo_screen_backfill(null,'{}'::jsonb,true,0);raise exception 'Client started backfill';exception when insufficient_privilege then null;end;
 execute 'reset role';
 end $proof$;select 'photo-screen-backfill-pass';rollback;`;
 const output=execFileSync('psql',['-XqAt','--dbname',database,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:20000,maxBuffer:1e6});
 assert.match(output,/photo-screen-backfill-pass/);
});
