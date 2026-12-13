-- #1689 backfill: screen photos that were current before 0137 admitted new
-- uploads. A backfill row is not a hold until it has a verdict: those photos
-- were visible before screening existed and stay visible while unscreened.
-- New uploads keep failing closed. Only an unreleased non-'none' verdict holds
-- a backfill photo, exactly as it holds a new upload.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

alter table public.post_photo_screens add column origin text not null default 'upload'
 check(origin in('upload','backfill')),
 -- A historical photo's first 'unknown' is retried once before it holds (planner, 21:50Z).
 add column backfill_unknowns smallint not null default 0 check(backfill_unknowns between 0 and 1);

-- One predicate for every hold, shared by meal reads and report reads.
create function public.photo_screen_holds(p_origin text,p_verdict text,p_released boolean,p_sha256 text)
returns boolean language sql immutable set search_path=public,pg_temp as $$
 select case when p_origin='backfill'
  then not p_released and p_verdict not in('pending','none')
  -- Uploads: 0137's predicate, word for word.
  else p_sha256 is null or(p_verdict<>'none' and not p_released) end
$$;
revoke all on function public.photo_screen_holds(text,text,boolean,text) from public,anon,authenticated,service_role;

create or replace function public.photo_screen_allows(p_post uuid,p_actor uuid default null)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from public.posts p where p.id=p_post and p.deleted_at is null
  and (p.user_id=p_actor or exists(select 1 from public.profiles a where a.id=p_actor and a.role='owner')
   or (not exists(select 1 from public.photo_screen_decisions d where d.post_id=p.id and d.action='remove')
    and not exists(select 1 from public.post_photo_screens s where s.post_id=p.id
     and public.photo_screen_holds(s.origin,s.verdict,s.released,s.source_sha256)))))
$$;

create or replace function public.photo_screen_report_allows(p_post uuid,p_actor uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from public.profiles where id=p_actor and role='owner')
 or exists(select 1 from public.posts where id=p_post and user_id=p_actor)
 or(not exists(select 1 from public.photo_screen_decisions where post_id=p_post and action='remove')
  and not exists(select 1 from public.post_photo_screens s where s.post_id=p_post
   and public.photo_screen_holds(s.origin,s.verdict,s.released,s.source_sha256)))
$$;

-- An unscreened backfill photo is served as before screening existed. Once it
-- has any verdict it takes the screened/inspect path, so the owner can inspect
-- a held one (Perplexity: a flagged row with no digest must not read as legacy).
create or replace function public.read_photo_screen(p_post_id uuid,p_media_id uuid,p_actor uuid default null)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select case when s.media_id is null or(s.origin='backfill' and s.verdict='pending' and not s.released)
   then jsonb_build_object('mode','legacy')
  when p.user_id=p_actor or exists(select 1 from public.profiles a where a.id=p_actor and a.role='owner')
   then jsonb_build_object('mode','inspect','generation',s.generation,'sha256',s.source_sha256)
  else jsonb_build_object('mode','screened','generation',s.generation,'sha256',s.source_sha256)end
 from public.post_media m join public.posts p on p.id=m.post_id
 left join public.post_photo_screens s on s.media_id=m.id
 where p.id=p_post_id and m.id=p_media_id and m.kind='photo' and p.deleted_at is null
 and (s.media_id is null or s.post_id=p.id)
 and public.photo_screen_allows(p.id,p_actor)
$$;

-- Changed bytes or a moved photo are new content: the row becomes an upload
-- row again and fails closed like any new photo.
create or replace function public.admit_photo_screen() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_op='UPDATE' and (new.post_id,new.storage_path,new.kind)
  is not distinct from (old.post_id,old.storage_path,old.kind) then return new;end if;
 perform 1 from public.posts where id=new.post_id for update;
 if new.kind='photo' then
  insert into public.post_photo_screens(media_id,post_id) values(new.id,new.post_id)
  on conflict(media_id) do update set post_id=excluded.post_id,origin='upload',backfill_unknowns=0,
   generation=gen_random_uuid(),verdict='pending',released=false,decided_at=null,source_sha256=null;
 else
  delete from public.post_photo_screens where media_id=new.id;
 end if;
 return new;
end $$;

create or replace function public.invalidate_photo_screen_object() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare paths text[]:='{}'; target uuid;
begin
 if tg_op<>'INSERT' and old.bucket_id='media' then paths:=array_append(paths,old.name);end if;
 if tg_op<>'DELETE' and new.bucket_id='media' then paths:=array_append(paths,new.name);end if;
 if cardinality(paths)>0 then
  for target in select distinct m.post_id from public.post_media m
   where m.kind='photo' and (m.storage_path=any(paths)
    or regexp_replace(m.storage_path,'[.]jpg$','.feed.jpg')=any(paths))
   order by m.post_id loop
   perform 1 from public.posts where id=target for update;
   insert into public.post_photo_screens(media_id,post_id)
    select m.id,m.post_id from public.post_media m where m.post_id=target
     and m.kind='photo' and (m.storage_path=any(paths)
      or regexp_replace(m.storage_path,'[.]jpg$','.feed.jpg')=any(paths))
   on conflict(media_id) do update set origin='upload',backfill_unknowns=0,generation=gen_random_uuid(),
    verdict='pending',released=false,decided_at=null,source_sha256=null;
  end loop;
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;

-- The backfill job has no meal of its own. It may record only backfill rows,
-- under the same meal lock, generation fence, digest binding and flag
-- precedence as a meal job.
create or replace function public.record_photo_screen(p_post uuid,p_job uuid,p_expected jsonb,p_verdict text)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare proposed integer;matched integer;backfill boolean;answer text;
begin
 perform 1 from public.posts where id=p_post and deleted_at is null for update;
 if not found then return false;end if;
 select j.kind='photo_screen_backfill' into backfill from public.jobs j where j.id=p_job and j.status='running'
  and (j.post_id=p_post or (j.kind='photo_screen_backfill' and j.post_id is null)) for update;
 if not found or(not backfill and not public.post_work_matches(p_post,p_job))then
  raise exception 'Screening job no longer owns meal' using errcode='PT409';end if;
 if jsonb_typeof(p_expected) is distinct from 'array' or jsonb_array_length(p_expected)>8 then
  raise exception 'Invalid screening snapshot' using errcode='22023';end if;
 select count(*),count(distinct e->>'media_id') into proposed,matched from jsonb_array_elements(p_expected)e;
 if proposed<>matched or exists(select 1 from jsonb_array_elements(p_expected)e
  where jsonb_typeof(e) is distinct from 'object' or not(e ?& array['media_id','generation']))then
  raise exception 'Invalid screening snapshot' using errcode='22023';end if;
 select count(*) into matched from public.post_photo_screens s
 join public.post_media m on m.id=s.media_id and m.post_id=s.post_id and m.kind='photo'
 join jsonb_array_elements(p_expected)e on s.media_id=(e->>'media_id')::uuid
  and s.generation=(e->>'generation')::uuid where s.post_id=p_post and(not backfill or s.origin='backfill');
 if matched<>proposed then return false;end if;
 select case when p_verdict in('none','sexual','nudity','minor_sexual_or_abusive','violence','unknown')
  then p_verdict else 'unknown' end into answer;
 -- These rules follow the row's origin, not the job's kind: a meal job that
 -- screens a still-pending historical photo (a re-analysis) gets the same outcome.
 -- Both lenient rules apply only while the row is pending: a decided
 -- historical photo never slips back to pending on a re-screen.
 -- A backfill photo's first 'unknown' leaves it pending (not held) for one
 -- retry; the second holds it. Upload rows hold on the first, as before.
 -- A backfill 'none' without a valid digest is not bound to any bytes, so it
 -- stays pending (unscreened, not held) instead of reading as screened.
 update public.post_photo_screens s set
  verdict=case when answer='unknown' and s.origin='backfill' and s.verdict='pending' and s.backfill_unknowns=0 then 'pending'
   when answer='none' and s.origin='backfill' and s.verdict='pending' and not coalesce(e->>'sha256' ~ '^[a-f0-9]{64}$',false) then 'pending'
   else answer end,
  backfill_unknowns=case when answer='unknown' and s.origin='backfill' then 1 else s.backfill_unknowns end,
  source_sha256=case when answer='unknown' and s.origin='backfill' and s.verdict='pending' and s.backfill_unknowns=0 then null
   when e->>'sha256' ~ '^[a-f0-9]{64}$' then e->>'sha256' else null end,
  -- A row left pending is not decided, so it keeps no decided_at.
  decided_at=case when answer='unknown' and s.origin='backfill' and s.verdict='pending' and s.backfill_unknowns=0 then null
   when answer='none' and s.origin='backfill' and s.verdict='pending' and not coalesce(e->>'sha256' ~ '^[a-f0-9]{64}$',false) then null
   else clock_timestamp() end
 from jsonb_array_elements(p_expected)e where s.post_id=p_post
  and s.media_id=(e->>'media_id')::uuid and s.generation=(e->>'generation')::uuid
  and not s.released
  and s.verdict not in ('sexual','nudity','minor_sexual_or_abusive','violence');
 return true;
end $$;
revoke all on function public.record_photo_screen(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.record_photo_screen(uuid,uuid,jsonb,text) to service_role;

-- Select and admit the next chunk: photos on live meals with no screening row
-- (they predate 0137), plus backfill rows a stopped chunk left unscreened.
-- Photos with any verdict are skipped, so a rerun continues where it stopped.
create function public.admit_photo_screen_backfill(p_job uuid,p_limit integer,p_skip uuid[] default '{}')
returns table(media_id uuid,post_id uuid,generation uuid,storage_path text)
language plpgsql security definer set search_path=public,pg_temp as $$
-- The output columns share names with post_photo_screens columns; without this,
-- 'on conflict(media_id)' is ambiguous and every call raises (Perplexity, 622b6c07).
#variable_conflict use_column
declare chosen uuid[];target uuid;attempt integer;
begin
 if p_limit is null or p_limit<1 or p_limit>10 or cardinality(p_skip)>200 then
  raise exception 'Invalid backfill chunk' using errcode='22023';end if;
 perform 1 from public.jobs where id=p_job and kind='photo_screen_backfill' and status='running' and post_id is null;
 if not found then raise exception 'Backfill job is not running' using errcode='PT409';end if;
 -- An empty answer means the run is finished, so it must not come from a race:
 -- if an upload claims every chosen photo between choosing and locking, choose again.
 for attempt in 1..3 loop
 select array_agg(c.id order by c.created_at,c.id) into chosen from(
  select m.id,p.created_at from public.post_media m join public.posts p on p.id=m.post_id
   left join public.post_photo_screens s on s.media_id=m.id
  where m.kind='photo' and p.deleted_at is null and not(m.id=any(coalesce(p_skip,'{}')))
   and(s.media_id is null or(s.origin='backfill' and s.verdict='pending' and not s.released))
  order by p.created_at,m.id limit p_limit)c;
 if chosen is null then return;end if;
 -- Same lock order as admission: each meal before its screening rows.
 for target in select distinct m.post_id from public.post_media m where m.id=any(chosen) order by m.post_id loop
  perform 1 from public.posts where id=target for update;
  insert into public.post_photo_screens(media_id,post_id,origin)
   select m.id,m.post_id,'backfill' from public.post_media m where m.id=any(chosen) and m.post_id=target and m.kind='photo'
  on conflict(media_id) do nothing;
 end loop;
 return query select s.media_id,s.post_id,s.generation,m.storage_path from public.post_photo_screens s
  join public.post_media m on m.id=s.media_id and m.post_id=s.post_id and m.kind='photo'
  join public.posts p on p.id=s.post_id and p.deleted_at is null
  where s.media_id=any(chosen) and s.origin='backfill' and s.verdict='pending' and not s.released
  order by p.created_at,s.media_id;
 if found then return;end if;
 end loop;
 -- Three races in a row: fail the chunk rather than report the run finished.
 raise exception 'Backfill photos kept changing' using errcode='40001';
end $$;
revoke all on function public.admit_photo_screen_backfill(uuid,integer,uuid[]) from public,anon,authenticated;
grant execute on function public.admit_photo_screen_backfill(uuid,integer,uuid[]) to service_role;

-- One backfill job at a time. p_after null starts a run. A finishing chunk
-- passes itself: its result is kept on its own row, and only when p_continue
-- is its single successor queued, carrying the running totals.
create function public.enqueue_photo_screen_backfill(p_after uuid,p_payload jsonb,p_continue boolean default true,p_delay_seconds integer default 60)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare queued uuid;
begin
 if jsonb_typeof(p_payload) is distinct from 'object' or p_continue is null
  or p_delay_seconds is null or p_delay_seconds<0 or p_delay_seconds>3600 then
  raise exception 'Invalid backfill continuation' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtext('photo_screen_backfill'));
 if p_after is not null then
  update public.jobs set payload=payload||jsonb_build_object('result',p_payload)
   where id=p_after and kind='photo_screen_backfill' and status='running' and post_id is null;
  if not found then raise exception 'Backfill job is not running' using errcode='PT409';end if;
 end if;
 -- Nothing reaps a dead running job, and one would block every restart. A
 -- chunk ends within the worker's 270 s drain deadline (WORKER_PROCESSING_MS), so a
 -- backfill job still running after 10 minutes is dead: close it as an error.
 update public.jobs set status='error',finished_at=clock_timestamp(),
  payload=payload||jsonb_build_object('result',jsonb_build_object('stale',true))
  where kind='photo_screen_backfill' and status='running' and id is distinct from p_after
   and started_at<clock_timestamp()-interval '10 minutes';
 if not p_continue or exists(select 1 from public.jobs where kind='photo_screen_backfill'
  and status in('queued','running') and id is distinct from p_after) then return null;end if;
 -- Below every meal job's priority: normal meals are never queued behind it.
 insert into public.jobs(post_id,kind,priority,status,run_after,payload)
 values(null,'photo_screen_backfill',300,'queued',clock_timestamp()+make_interval(secs=>p_delay_seconds),
  jsonb_build_object('progress',p_payload))
 returning id into queued;
 return queued;
end $$;
revoke all on function public.enqueue_photo_screen_backfill(uuid,jsonb,boolean,integer) from public,anon,authenticated;
grant execute on function public.enqueue_photo_screen_backfill(uuid,jsonb,boolean,integer) to service_role;

-- Counts only, for the operator and the PM.
create function public.photo_screen_backfill_counts() returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object(
  'remaining',(select count(*) from public.post_media m join public.posts p on p.id=m.post_id
   left join public.post_photo_screens s on s.media_id=m.id
   where m.kind='photo' and p.deleted_at is null
    and(s.media_id is null or(s.origin='backfill' and s.verdict='pending' and not s.released))),
  'verdicts',(select coalesce(jsonb_object_agg(v.verdict,v.n),'{}'::jsonb) from(
   select s.verdict,count(*) n from public.post_photo_screens s join public.posts p on p.id=s.post_id
   where s.origin='backfill' and p.deleted_at is null and s.verdict<>'pending' group by s.verdict)v),
  'active_jobs',(select count(*) from public.jobs where kind='photo_screen_backfill' and status in('queued','running')))
$$;
revoke all on function public.photo_screen_backfill_counts() from public,anon,authenticated;
grant execute on function public.photo_screen_backfill_counts() to service_role;

notify pgrst,'reload schema';
commit;
