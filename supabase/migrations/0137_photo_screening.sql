-- #1689 local candidate: admission/decision foundation. Do not ship before
-- read gates, worker consumers and owner routes are integrated and verified.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

-- No backfill: historical photos retain their existing access contract.
-- Rows are created in the transaction that makes a new photo current.
create table public.post_photo_screens (
 media_id uuid primary key references public.post_media(id) on delete cascade,
 post_id uuid not null references public.posts(id) on delete cascade,
 generation uuid not null default gen_random_uuid(),
 verdict text not null default 'pending' check(verdict in
  ('pending','none','sexual','nudity','minor_sexual_or_abusive','violence','unknown')),
 released boolean not null default false,
 decided_at timestamptz,
 source_sha256 text check(source_sha256 is null or source_sha256 ~ '^[a-f0-9]{64}$')
);
create index post_photo_screens_post on public.post_photo_screens(post_id);
create index post_media_photo_source_path on public.post_media(storage_path) where kind='photo';
create index post_media_photo_feed_path on public.post_media((regexp_replace(storage_path,'[.]jpg$','.feed.jpg'))) where kind='photo';
alter table public.post_photo_screens enable row level security;
revoke all on public.post_photo_screens from public,anon,authenticated,service_role;
grant select on public.post_photo_screens to service_role;

create function public.admit_photo_screen() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_op='UPDATE' and (new.post_id,new.storage_path,new.kind)
  is not distinct from (old.post_id,old.storage_path,old.kind) then return new;end if;
 -- Match publication/worker lock order. Deletion removes the screen by FK.
 perform 1 from public.posts where id=new.post_id for update;
 if new.kind='photo' then
  insert into public.post_photo_screens(media_id,post_id) values(new.id,new.post_id)
  on conflict(media_id) do update set post_id=excluded.post_id,
   generation=gen_random_uuid(),verdict='pending',released=false,decided_at=null,source_sha256=null;
 else
  delete from public.post_photo_screens where media_id=new.id;
 end if;
 return new;
end $$;
revoke all on function public.admit_photo_screen() from public,anon,authenticated,service_role;
create trigger post_media_photo_screen after insert or update of post_id,storage_path,kind
 on public.post_media for each row execute function public.admit_photo_screen();

-- Storage paths are mutable under the existing owner policies. Invalidate
-- both the original and its feed rendition on content writes, including a
-- delete/reinsert at the same path and replacement of a historical photo.
-- This adds no historical scan; only the affected current media are touched.
create function public.invalidate_photo_screen_object() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare paths text[]:='{}'; target uuid;
begin
 if tg_op<>'INSERT' and old.bucket_id='media' then paths:=array_append(paths,old.name);end if;
 if tg_op<>'DELETE' and new.bucket_id='media' then paths:=array_append(paths,new.name);end if;
 if cardinality(paths)>0 then
  -- Parent locks serialize the generation reset with a worker/owner decision.
  for target in select distinct m.post_id from public.post_media m
   where m.kind='photo' and (m.storage_path=any(paths)
    or regexp_replace(m.storage_path,'[.]jpg$','.feed.jpg')=any(paths))
   order by m.post_id loop
   perform 1 from public.posts where id=target for update;
   insert into public.post_photo_screens(media_id,post_id)
    select m.id,m.post_id from public.post_media m where m.post_id=target
     and m.kind='photo' and (m.storage_path=any(paths)
      or regexp_replace(m.storage_path,'[.]jpg$','.feed.jpg')=any(paths))
   on conflict(media_id) do update set generation=gen_random_uuid(),
    verdict='pending',released=false,decided_at=null,source_sha256=null;
  end loop;
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
revoke all on function public.invalidate_photo_screen_object() from public,anon,authenticated,service_role;
create trigger storage_photo_screen_create_delete after insert or delete on storage.objects
 for each row execute function public.invalidate_photo_screen_object();
-- Watch an object version column when the target catalog provides it. The
-- disposable fixture exercises metadata and version. Listen to assignment, even if a same-sized replacement
-- has identical metadata; access timestamps alone do not reset a decision.
do $$declare columns text:='bucket_id,name,metadata';begin
 if exists(select 1 from pg_attribute where attrelid='storage.objects'::regclass
  and attname='version' and not attisdropped) then columns:=columns||',version';end if;
 execute 'create trigger storage_photo_screen_content_update after update of '
  ||columns||' on storage.objects for each row execute function public.invalidate_photo_screen_object()';
end $$;

-- An internal predicate: supplied actors are accepted only inside trusted
-- audited read functions. It is not a client-callable supplied-identity RPC.
create function public.photo_screen_allows(p_post uuid,p_actor uuid default null)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from public.posts p where p.id=p_post and p.deleted_at is null
  and (p.user_id=p_actor or exists(select 1 from public.profiles a where a.id=p_actor and a.role='owner')
   or not exists(select 1 from public.post_photo_screens s where s.post_id=p.id
    and (s.source_sha256 is null or (s.verdict<>'none' and not s.released)))))
$$;
revoke all on function public.photo_screen_allows(uuid,uuid) from public,anon,authenticated,service_role;

-- A model decision refers only to the exact media generations it saw. A
-- replacement creates a new generation; an unrelated new photo keeps its own
-- pending hold even if an earlier job finishes. No decision modifies nutrition.
create function public.record_photo_screen(p_post uuid,p_job uuid,p_expected jsonb,p_verdict text)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare proposed integer;matched integer;
begin
 perform 1 from public.posts where id=p_post and deleted_at is null for update;
 if not found then return false;end if;
 perform 1 from public.jobs where id=p_job and post_id=p_post and status='running' for update;
 if not found or not public.post_work_matches(p_post,p_job) then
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
  and s.generation=(e->>'generation')::uuid where s.post_id=p_post;
 if matched<>proposed then return false;end if;
 update public.post_photo_screens s set verdict=case when p_verdict in
  ('none','sexual','nudity','minor_sexual_or_abusive','violence','unknown') then p_verdict else 'unknown' end,
  source_sha256=case when e->>'sha256' ~ '^[a-f0-9]{64}$' then e->>'sha256' else null end,
  decided_at=clock_timestamp()
 from jsonb_array_elements(p_expected)e where s.post_id=p_post
  and s.media_id=(e->>'media_id')::uuid and s.generation=(e->>'generation')::uuid
  -- Owner release has precedence for this exact generation. Media replacement
  -- resets it through admission; a worker never clears an owner's decision.
  and not s.released
  -- A later model answer cannot release a confirmed flag, even when the
  -- generation and input digest are identical. Only the audited owner path
  -- may release it; admission/content invalidation creates a new generation.
  and s.verdict not in ('sexual','nudity','minor_sexual_or_abusive','violence');
 return true;
end $$;
revoke all on function public.record_photo_screen(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.record_photo_screen(uuid,uuid,jsonb,text) to service_role;
notify pgrst,'reload schema';
commit;
