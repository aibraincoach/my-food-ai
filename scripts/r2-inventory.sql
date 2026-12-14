begin isolation level repeatable read read only;
set local statement_timeout = '8s';
set local lock_timeout = '2s';

with meals as materialized (
  select id, user_id::text || '/' || id::text as prefix, removal_analysis_base,
    case when deleted_at is null then 'live'
         when deleted_at > transaction_timestamp() - interval '30 days' then 'restorable'
         else 'expired_meal' end as class
  from public.posts
), media as materialized (
  select m.storage_path, m.kind, p.class
  from public.post_media m join meals p on p.id = m.post_id
), drafts as materialized (
  -- A draft's reservation is live while it is unpublished and its cleanup job
  -- has not run. R2 serves alone after cutover (no fallback), so a live draft's
  -- objects are copied; an expired one's are not (planner 12-14 04:13Z).
  select d.user_id::text || '/' || d.id::text as prefix,
    (j.id is null or j.status in ('queued','running')) as live
  from public.post_upload_drafts d left join public.jobs j on j.id = d.cleanup_job_id
  where not d.published
), photo_paths as (
  select storage_path as path, class, 'post_media' as family from media
  union all
  select regexp_replace(storage_path, '[.]jpg$', '.feed.jpg'), class, 'feed'
  from media where kind = 'photo' and storage_path like '%.jpg'
  union all
  select regexp_replace(storage_path, '[.]jpg$', '.sharp-v2-' || width || '.webp'), class, 'width'
  from media cross join (values (320), (640), (1080), (1200), (1600)) widths(width)
  where kind = 'photo' and storage_path like '%.jpg'
), mask_paths as (
  select i.mask_path as path, p.class from public.post_items i join meals p on p.id=i.post_id
  where i.mask_path is not null
  union
  select item->>'mask_path', p.class from meals p
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(p.removal_analysis_base->'rows')='array'
      then p.removal_analysis_base->'rows' else '[]'::jsonb end
  ) as retained(item)
  where item->>'mask_path' is not null
), references_to_copy as (
  select path, class, family from photo_paths
  union all
  -- Revert can restore a superseded item, so keep its mask too.
  select path, class, 'mask' from mask_paths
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
), canonical_paths as (
  select path from photo_paths where family in ('post_media','feed') and class <> 'expired_meal'
  union
  select path from mask_paths where class <> 'expired_meal'
  union
  select photo_path from public.label_readings where photo_path is not null
  union
  select p.id || '/avatar/' || p.avatar_media_id || '/' || v.size || '.webp'
  from public.profiles p cross join lateral (
    values (96), (case when p.avatar_large_px=384 and p.avatar_size_media_id=p.avatar_media_id then 384 else 256 end)
  ) as v(size)
  where p.avatar_media_id is not null
), objects as materialized (
  select id, name as path, metadata, created_at, updated_at,
    split_part(name, '/', 1) || '/' || split_part(name, '/', 2) as prefix
  from storage.objects where bucket_id = 'media'
  order by name limit 25001
), classified as (
  select o.*, coalesce(i.families, case when d.live then array['live_draft'] end) as families,
    coalesce(i.class,
      case when d.prefix is not null then 'draft'
           when p.class = 'restorable' then 'restorable'
           when p.class = 'expired_meal' then 'expired_meal'
           when (p.prefix is not null and o.path ~ '/(cards/[0-9a-f-]{36}/card[.]png|[0-9]+[.]sharp-v[0-9]+-[0-9]+[.]webp)$')
             or (o.path ~ '/avatar/[0-9a-f-]{36}/(96|256|384)[.]webp$' and profile.id is not null
                 and split_part(o.path, '/', 3) is distinct from profile.avatar_media_id::text)
             then 'obsolete_derivative'
           when p.prefix is not null then 'other_meal_object'
           when profile.id is not null then 'other_account_object'
           else 'orphan_candidate' end
    ) as class
  from objects o
  left join reference_index i on i.path=o.path
  left join meals p on p.prefix=o.prefix
  left join drafts d on d.prefix=o.prefix
  left join public.profiles profile on profile.id::text=split_part(o.path,'/',1)
)
select json_build_object(
  'capturedAt', transaction_timestamp(),
  'canonicalPaths', coalesce((select json_agg(path order by path) from canonical_paths), '[]'::json),
  'overwritePolicies', coalesce((
    select json_agg(policyname order by policyname) from pg_policies
    where schemaname='storage' and tablename='objects' and cmd in ('UPDATE','ALL')
  ), '[]'::json),
  'objects', coalesce((
    select json_agg(json_build_object(
      'path', o.path, 'id', o.id, 'bytes', o.metadata->>'size', 'mimetype', o.metadata->>'mimetype',
      'createdAt', o.created_at, 'updatedAt', o.updated_at,
      'class', o.class, 'references', coalesce(o.families, array[]::text[])
    ) order by o.path)
    from classified o
  ), '[]'::json)
);
commit;
