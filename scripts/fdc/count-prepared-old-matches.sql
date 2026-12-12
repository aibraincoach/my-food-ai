-- SOURCE ONLY / future ONE bounded read-only aggregate; no contents/account IDs.
-- Counts old-version prepared-meal candidates, NOT a claim that all are wrong.
begin read only;
set local statement_timeout='5s';set local lock_timeout='1s';
with candidates as materialized(
 select distinct p.id,n.source_ref,n.resolution->>'matcherVersion' as version,
 exists(select 1 from public.jobs j where j.post_id=p.id and j.status in('queued','running'))as inflight
 from public.posts p join public.current_post_items i on i.post_id=p.id join public.item_nutrition n on n.post_item_id=i.id
 where p.deleted_at is null and p.status='ready'and n.source_ref~'^([1-9][0-9]*|mext:[0-9]{5})$'
 and coalesce(n.resolution->>'matcherVersion','')<>'food-reference-v14-guarded-closest'

)
select jsonb_build_object('oldVersionMatchedMealCandidates',count(distinct id),'known2656858MatchedMeals',count(distinct id)filter(where source_ref='2656858'),'candidatesWithInflightJobs',count(distinct id)filter(where inflight))from candidates;
rollback;
