begin;
-- Keep the hidden retrieval bridge in the same post-locked revision.
select id from public.posts where id=:'post'::uuid for update \g /dev/null
with old as (
  update public.post_items i set superseded_at = now()
  where i.post_id = :'post'::uuid and i.superseded_at is null
    and exists (select 1 from public.posts p where p.id = i.post_id and p.status = 'ready' and p.deleted_at is null)
    and not exists (select 1 from public.jobs j where j.post_id = i.post_id and j.status in ('queued', 'running'))
  returning i.*
), replacements as materialized (
 select o.*,gen_random_uuid() as new_id,n.source_ref,n.name_ja
 from old o left join public.item_nutrition n on n.post_item_id=o.id
), inserted as (
 insert into public.post_items (id,post_id,name,portion_text,portion_grams,box,mask_path,confidence,source,gtin,
                                not_eaten_grams,count_text,not_eaten_count_text,not_eaten_calories,supersedes)
 select r.new_id,r.post_id,r.name,r.portion_text,r.portion_grams,r.box,r.mask_path,r.confidence,r.source,r.gtin,
        r.not_eaten_grams,r.count_text,r.not_eaten_count_text,r.not_eaten_calories,
        case when r.source_ref ~ '^(barcode(-own)?:|off:|label|user:)' or r.gtin is not null then r.id end
 from replacements r returning id
)
-- A hidden-only placeholder preserves the exact old key for explicit rematch.
-- It supplies no nutrition, record or inferred translation. Legacy NULL keys
-- create no placeholder, preserving the previous EN/NULL request shape.
select public.write_item_nutrition(i.id,jsonb_build_object('name_ja',r.name_ja))
from inserted i join replacements r on i.id=r.new_id where r.name_ja is not null \g /dev/null

update public.posts set status = 'queued', fail_reason = null
where id = :'post'::uuid and status = 'ready'
  and exists (select 1 from public.post_items i where i.post_id = :'post'::uuid and i.superseded_at is null);
insert into public.jobs (post_id, kind, priority, status, payload)
select p.id, 'recompute', 200, 'queued', '{"operator":"rematch"}'::jsonb
from public.posts p where p.id = :'post'::uuid and p.status = 'queued'
  and not exists (select 1 from public.jobs j where j.post_id = p.id and j.status in ('queued', 'running'));
commit;
