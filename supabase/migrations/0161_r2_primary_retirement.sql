begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
-- Apply only after the generation-versioned writers are deployed.
drop policy if exists media_owner_update on storage.objects;
drop policy if exists media_avatar_update on storage.objects;

create function public.inspect_r2_primary_retirement(p_paths text[])
returns table(path text,version text,size text,mimetype text,"cacheControl" text,referenced boolean,protected boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
#variable_conflict use_column
begin
 if p_paths is null or cardinality(p_paths)>25 or array_position(p_paths,null) is not null then raise exception 'Invalid primary retirement batch' using errcode='22023';end if;
 if exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname in('media_owner_update','media_avatar_update'))then raise exception 'Primary overwrites are not retired' using errcode='55000';end if;
 return query
with meals as materialized (
  select id,
    case when deleted_at is null then 'live'
         when deleted_at > transaction_timestamp() - interval '30 days' then 'restorable'
         else 'expired_meal' end as class
  from public.posts
), media as materialized (
  select m.storage_path, m.kind, p.class
  from public.post_media m join meals p on p.id = m.post_id
), photo_paths as (
  select storage_path as path, class, 'post_media' as family from media
  union all
  select regexp_replace(storage_path, '[.]jpg$', '.feed.jpg'), class, 'feed'
  from media where kind = 'photo' and storage_path like '%.jpg'
  union all
  select regexp_replace(storage_path, '[.]jpg$', '.sharp-v2-' || width || '.webp'), class, 'width'
  from media cross join (values (320), (640), (1080), (1200), (1600)) widths(width)
  where kind = 'photo' and storage_path like '%.jpg'
), references_to_copy as (
  select path, class, family from photo_paths
  union all
  -- Revert can restore a superseded item, so keep its mask too.
  select i.mask_path, p.class, 'mask'
  from public.post_items i join meals p on p.id = i.post_id where i.mask_path is not null
  union all
  select p.id || '/avatar/' || p.avatar_media_id || '/' || size || '.webp', 'live', 'avatar'
  from public.profiles p cross join (values (96), (256), (384)) variants(size)
  where p.avatar_media_id is not null
  union all
  select photo_path, 'label_reading', 'label_reading' from public.label_readings
  union all
  select path, 'draft', 'attachment'
  from public.post_photo_attachments a
  cross join lateral (values (a.stage_path), (a.target_path),
      (regexp_replace(a.stage_path, '[.]jpg$', '.feed.jpg')),
      (regexp_replace(a.target_path, '[.]jpg$', '.feed.jpg'))) reserved(path)
  where a.media_id is null
  union all
  select path, 'draft', 'staged_upload' from public.jobs j
  cross join lateral jsonb_array_elements_text(
    case when jsonb_typeof(j.payload->'paths') = 'array' then j.payload->'paths' else '[]'::jsonb end
  ) as staged(path)
  where j.kind='media_cleanup' and j.status='queued' and j.run_after > transaction_timestamp()
    and j.post_id is null and j.payload->>'exact' is distinct from 'true'
), reference_index as (
  select path, array_agg(distinct family order by family) as families,
    (array_agg(class order by case class when 'live' then 1 when 'restorable' then 2 when 'draft' then 3 else 4 end, class))[1] as class
  from references_to_copy group by path
)
 select o.name,o.version::text,o.metadata->>'size',o.metadata->>'mimetype',o.metadata->>'cacheControl',
  coalesce(i.class<>'expired_meal',false),
  (exists(select 1 from public.post_upload_drafts d left join public.jobs j on j.id=d.cleanup_job_id
    where not d.published and d.user_id::text||'/'||d.id::text=split_part(o.name,'/',1)||'/'||split_part(o.name,'/',2)
      and (j.id is null or (j.status='queued' and j.run_after>transaction_timestamp())))
   or exists(select 1 from public.jobs j where j.kind='media_cleanup' and j.post_id is null and j.status='queued' and j.run_after>transaction_timestamp()
    and j.payload->>'exact' is distinct from 'true'
    and (j.payload->>'owner_id')||'/'||(j.payload->>'deleted_post_id')=split_part(o.name,'/',1)||'/'||split_part(o.name,'/',2))
   or exists(select 1 from public.post_photo_attachments a join public.jobs j on j.id=a.cleanup_job_id
    where a.media_id is null and j.status='queued' and j.run_after>transaction_timestamp()
     and o.name in(a.stage_path,a.target_path,regexp_replace(a.stage_path,'[.]jpg$','.feed.jpg'),regexp_replace(a.target_path,'[.]jpg$','.feed.jpg'))))
 from storage.objects o left join reference_index i on i.path=o.name
 where o.bucket_id='media' and o.name=any(p_paths);
end $$;
revoke all on function public.inspect_r2_primary_retirement(text[]) from public,anon,authenticated;
grant execute on function public.inspect_r2_primary_retirement(text[]) to service_role;

-- Exact post-commit failures only; this is never a scan of the meal library.
create table public.r2_primary_staging_retry(
 path text primary key references public.media_r2_copy(path),
 created_at timestamptz not null default now(),
 attempts integer not null default 0 check(attempts>=0),
 last_error text,last_attempt_at timestamptz
);
alter table public.r2_primary_staging_retry enable row level security;
revoke all on public.r2_primary_staging_retry from public,anon,authenticated;
grant select,insert,delete on public.r2_primary_staging_retry to service_role;
create function public.list_r2_primary_staging() returns setof text
language sql stable security definer set search_path=public,pg_temp as $$
 select r.path from public.r2_primary_staging_retry r
 join storage.objects o on o.bucket_id='media' and o.name=r.path
 cross join lateral public.inspect_r2_primary_retirement(array[r.path]) inspected
 where r.attempts<5 and not inspected.protected and not exists(select 1 from public.post_media m where r.path=m.storage_path or r.path=regexp_replace(m.storage_path,'[.]jpg$','.feed.jpg'))
 and not exists(select 1 from public.profiles p where p.avatar_media_id is not null
   and r.path like p.id::text||'/avatar/'||p.avatar_media_id::text||'/%')
 order by r.created_at,r.path limit 25;
$$;
revoke all on function public.list_r2_primary_staging() from public,anon,authenticated;
grant execute on function public.list_r2_primary_staging() to service_role;
create function public.fail_r2_primary_staging(p_path text,p_error text) returns void
language sql security definer set search_path=public,pg_temp as $$
 update public.r2_primary_staging_retry set attempts=attempts+1,last_error=left(p_error,200),last_attempt_at=now() where path=p_path;
$$;
revoke all on function public.fail_r2_primary_staging(text,text) from public,anon,authenticated;
grant execute on function public.fail_r2_primary_staging(text,text) to service_role;
create function public.queue_r2_primary_sweep() returns void
language sql security definer set search_path=public,pg_temp as $$
 insert into public.jobs(post_id,kind,priority,status,payload)
 select null,'media_cleanup',200,'queued','{"r2_primary_sweep":true}'::jsonb
 where not exists(select 1 from public.jobs where kind='media_cleanup' and payload->>'r2_primary_sweep'='true' and status in('queued','running'));
$$;
revoke all on function public.queue_r2_primary_sweep() from public,anon,authenticated;
grant execute on function public.queue_r2_primary_sweep() to service_role;
select cron.schedule('r2-primary-staging-sweep','*/5 * * * *','select public.queue_r2_primary_sweep()');
notify pgrst,'reload schema';
commit;
