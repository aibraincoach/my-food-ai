-- #1810 Part 2: link close photos into one meal without rewriting the posts.
-- A group record links posts; every post keeps its own foods, time and edits.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

create table public.meal_groups (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(id) on delete cascade,
 caption_override text check(caption_override is null or char_length(caption_override)<=2000),
 dismissed_at timestamptz,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp()
);
create table public.meal_group_posts (
 group_id uuid not null references public.meal_groups(id) on delete cascade,
 post_id uuid not null unique references public.posts(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 position integer not null check(position>=0),
 added_at timestamptz not null default clock_timestamp(),
 primary key(group_id, post_id)
);
create index meal_groups_user on public.meal_groups(user_id, created_at desc);
create index meal_group_posts_group on public.meal_group_posts(group_id, position);
create index meal_group_posts_user on public.meal_group_posts(user_id);

alter table public.meal_groups enable row level security;
alter table public.meal_group_posts enable row level security;
create policy meal_groups_owner on public.meal_groups for select to authenticated using(user_id=auth.uid());
create policy meal_group_posts_owner on public.meal_group_posts for select to authenticated using(user_id=auth.uid());
revoke all on public.meal_groups, public.meal_group_posts from public,anon,authenticated;
grant select on public.meal_groups, public.meal_group_posts to authenticated;
grant all on public.meal_groups, public.meal_group_posts to service_role;

-- The same-place distance is the app's PRIOR.placeMetres (150 m); tests fail if they differ.
create function public.meal_group_distance_metres() returns double precision
language sql immutable set search_path='' as $$ select 150::double precision $$;
revoke all on function public.meal_group_distance_metres() from public,anon,authenticated;
grant execute on function public.meal_group_distance_metres() to authenticated,service_role;

create function public.meal_group_distance_m(p_lat1 double precision,p_lng1 double precision,p_lat2 double precision,p_lng2 double precision) returns double precision
language sql immutable set search_path='' as $$
 select 6371000::double precision * 2 * asin(least(1::double precision, sqrt(
  power(sin(radians(p_lat2-p_lat1)/2),2) + cos(radians(p_lat1))*cos(radians(p_lat2))*power(sin(radians(p_lng2-p_lng1)/2),2)
 )));
$$;
revoke all on function public.meal_group_distance_m(double precision,double precision,double precision,double precision) from public,anon,authenticated;
grant execute on function public.meal_group_distance_m(double precision,double precision,double precision,double precision) to authenticated,service_role;

-- Shared checks: every post is the caller's, ready, not deleted, has a place, and shares one audience/day/sitting.
create function public.meal_group_can_link(p_posts uuid[], p_time_zone text) returns void
language plpgsql security invoker set search_path=public,pg_temp as $$
declare n int; vis text; d date; prev_eaten timestamptz; prev_lat double precision; prev_lng double precision; r record; gap constant interval := interval '30 minutes'; max_m double precision := public.meal_group_distance_metres();
begin
 if p_posts is null or cardinality(p_posts) < 2 then raise exception 'At least two photos are needed' using errcode='22023'; end if;
 if (select count(distinct x) from unnest(p_posts) x) <> cardinality(p_posts) then raise exception 'Duplicate photos' using errcode='22023'; end if;
 if p_time_zone is null or not exists(select 1 from pg_timezone_names where name=p_time_zone) then raise exception 'Invalid time zone' using errcode='22023'; end if;
 for r in
  select p.id, p.visibility, (p.eaten_at at time zone p_time_zone)::date as day, p.eaten_at, l.lat, l.lng
  from public.posts p left join public.post_locations l on l.post_id=p.id
  where p.id = any(p_posts) and p.user_id = auth.uid() and p.deleted_at is null and p.status='ready'
  order by p.eaten_at, p.id
 loop
  if r.lat is null or r.lng is null then raise exception 'A photo has no place' using errcode='22023'; end if;
  if vis is null then vis:=r.visibility; d:=r.day; end if;
  if r.visibility is distinct from vis then raise exception 'Photos have different audiences' using errcode='22023'; end if;
  if r.day is distinct from d then raise exception 'A meal cannot cross midnight' using errcode='22023'; end if;
  if prev_eaten is not null and (r.eaten_at - prev_eaten) > gap then raise exception 'Photos are more than 30 minutes apart' using errcode='22023'; end if;
  if prev_lat is not null and public.meal_group_distance_m(prev_lat,prev_lng,r.lat,r.lng) > max_m then raise exception 'Photos are more than 150 m apart' using errcode='22023'; end if;
  prev_eaten:=r.eaten_at; prev_lat:=r.lat; prev_lng:=r.lng;
 end loop;
 if (select count(*) from public.posts where id = any(p_posts) and user_id=auth.uid() and deleted_at is null and status='ready') <> cardinality(p_posts) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
end $$;
revoke all on function public.meal_group_can_link(uuid[],text) from public,anon,authenticated;
grant execute on function public.meal_group_can_link(uuid[],text) to authenticated,service_role;

-- Make the given photos one meal. Safe to repeat: same set returns the same group.
create function public.group_meals(p_post_ids uuid[], p_time_zone text default 'UTC') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare gid uuid; existing uuid; n int; r record; pos int:=0;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501'; end if;
 select count(*) into n from public.meal_group_posts where post_id = any(p_post_ids) and user_id=auth.uid();
 if n = cardinality(p_post_ids) and n >= 2 then
  select group_id into existing from public.meal_group_posts where post_id = any(p_post_ids) and user_id=auth.uid() group by group_id having count(*)=n limit 1;
  if existing is not null then return jsonb_build_object('ok',true,'group_id',existing,'joined',0); end if;
 end if;
 if exists(select 1 from public.meal_group_posts where post_id = any(p_post_ids) and user_id=auth.uid()) then raise exception 'A photo is already in another meal' using errcode='PT409'; end if;
 perform public.meal_group_can_link(p_post_ids, p_time_zone);
 insert into public.meal_groups(user_id) values(auth.uid()) returning id into gid;
 for r in select p.id from public.posts p where p.id = any(p_post_ids) and p.user_id=auth.uid() order by p.eaten_at, p.id loop
  insert into public.meal_group_posts(group_id,post_id,user_id,position) values(gid,r.id,auth.uid(),pos); pos:=pos+1;
 end loop;
 return jsonb_build_object('ok',true,'group_id',gid,'joined',cardinality(p_post_ids));
end $$;
revoke all on function public.group_meals(uuid[],text) from public,anon,authenticated;
grant execute on function public.group_meals(uuid[],text) to authenticated,service_role;

-- Add one later photo to an existing group. Safe to repeat.
create function public.join_meal_group(p_group_id uuid, p_post_id uuid, p_time_zone text default 'UTC') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare g public.meal_groups; uid uuid:=auth.uid(); p record; last record; before_r record; after_r record; max_m double precision := public.meal_group_distance_metres(); gap constant interval := interval '30 minutes'; pos int;
begin
 if uid is null and auth.role()='service_role' then
  select user_id into uid from public.meal_groups where id=p_group_id;
 end if;
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 select * into g from public.meal_groups where id=p_group_id and user_id=uid for update;
 if not found then raise exception 'Meal unavailable' using errcode='42501'; end if;
 if exists(select 1 from public.meal_group_posts where group_id=p_group_id and post_id=p_post_id) then return jsonb_build_object('ok',true,'group_id',p_group_id,'joined',0); end if;
 if exists(select 1 from public.meal_group_posts where post_id=p_post_id and user_id=uid) then raise exception 'A photo is already in another meal' using errcode='PT409'; end if;
 -- A soft-deleted group cannot take a live photo.
 if not exists(select 1 from public.meal_group_posts gp join public.posts p2 on p2.id=gp.post_id
   where gp.group_id=p_group_id and p2.deleted_at is null) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 select p2.id,p2.visibility,(p2.eaten_at at time zone p_time_zone)::date as day,p2.eaten_at,l.lat,l.lng into p
 from public.posts p2 left join public.post_locations l on l.post_id=p2.id
 where p2.id=p_post_id and p2.user_id=uid and p2.deleted_at is null and p2.status='ready';
 if not found or p.lat is null or p.lng is null then raise exception 'A photo has no place' using errcode='22023'; end if;
 select p3.eaten_at,p3.visibility,(p3.eaten_at at time zone p_time_zone)::date as day,l.lat,l.lng into last
 from public.meal_group_posts gp join public.posts p3 on p3.id=gp.post_id left join public.post_locations l on l.post_id=p3.id
 where gp.group_id=p_group_id and p3.deleted_at is null order by p3.eaten_at desc, p3.id desc limit 1;
 if last.visibility is distinct from p.visibility then raise exception 'Photos have different audiences' using errcode='22023'; end if;
 if last.day is distinct from p.day then raise exception 'A meal cannot cross midnight' using errcode='22023'; end if;
 -- Compare with the photo's chronological neighbours: the latest member at or
 -- before its time and the earliest member after it.
 select p3.id,p3.eaten_at,l.lat,l.lng into before_r
 from public.meal_group_posts gp join public.posts p3 on p3.id=gp.post_id left join public.post_locations l on l.post_id=p3.id
 where gp.group_id=p_group_id and p3.deleted_at is null and p3.eaten_at<=p.eaten_at order by p3.eaten_at desc,p3.id desc limit 1;
 select p3.id,p3.eaten_at,l.lat,l.lng into after_r
 from public.meal_group_posts gp join public.posts p3 on p3.id=gp.post_id left join public.post_locations l on l.post_id=p3.id
 where gp.group_id=p_group_id and p3.deleted_at is null and p3.eaten_at>p.eaten_at order by p3.eaten_at asc,p3.id asc limit 1;
 if before_r.id is not null then
  if p.eaten_at - before_r.eaten_at > gap then raise exception 'Photos are more than 30 minutes apart' using errcode='22023'; end if;
  if before_r.lat is null or before_r.lng is null or public.meal_group_distance_m(before_r.lat,before_r.lng,p.lat,p.lng) > max_m then raise exception 'Photos are more than 150 m apart' using errcode='22023'; end if;
 end if;
 if after_r.id is not null then
  if after_r.eaten_at - p.eaten_at > gap then raise exception 'Photos are more than 30 minutes apart' using errcode='22023'; end if;
  if after_r.lat is null or after_r.lng is null or public.meal_group_distance_m(after_r.lat,after_r.lng,p.lat,p.lng) > max_m then raise exception 'Photos are more than 150 m apart' using errcode='22023'; end if;
 end if;
 select coalesce(max(position)+1,0) into pos from public.meal_group_posts where group_id=p_group_id;
 insert into public.meal_group_posts(group_id,post_id,user_id,position) values(p_group_id,p_post_id,uid,pos);
 -- Keep photo order chronological even when an earlier photo joins later.
 with ordered as (
  select gp.post_id,row_number() over (order by p2.eaten_at,p2.id)-1 as new_position
  from public.meal_group_posts gp join public.posts p2 on p2.id=gp.post_id where gp.group_id=p_group_id
 )
 update public.meal_group_posts gp set position=o.new_position from ordered o where gp.group_id=p_group_id and gp.post_id=o.post_id;
 update public.meal_groups set updated_at=clock_timestamp() where id=p_group_id;
 return jsonb_build_object('ok',true,'group_id',p_group_id,'joined',1);
end $$;
revoke all on function public.join_meal_group(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.join_meal_group(uuid,uuid,text) to authenticated,service_role;

-- Undo one photo: it becomes separate; a group left with fewer than two photos dissolves. Safe to repeat.
create function public.remove_meal_from_group(p_post_id uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare gid uuid; remaining int;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501'; end if;
 select group_id into gid from public.meal_group_posts where post_id=p_post_id and user_id=auth.uid();
 if gid is null then return jsonb_build_object('ok',true,'group_id',null,'removed',0); end if;
 -- Serialize group mutations with join_meal_group (same parent row lock).
 perform 1 from public.meal_groups where id=gid and user_id=auth.uid() for update;
 delete from public.meal_group_posts where group_id=gid and post_id=p_post_id and user_id=auth.uid();
 -- Keep positions contiguous from 0 after any removal, so the earliest remaining
 -- photo is still the group's representative for the SQL readers.
 with ordered as (
  select gp.post_id,row_number() over (order by p2.eaten_at,p2.id)-1 as new_position
  from public.meal_group_posts gp join public.posts p2 on p2.id=gp.post_id where gp.group_id=gid
 )
 update public.meal_group_posts gp set position=o.new_position from ordered o where gp.group_id=gid and gp.post_id=o.post_id;
 select count(*) into remaining from public.meal_group_posts where group_id=gid;
 if remaining < 2 then delete from public.meal_groups where id=gid and user_id=auth.uid(); end if;
 update public.meal_groups set updated_at=clock_timestamp() where id=gid and user_id=auth.uid();
 return jsonb_build_object('ok',true,'group_id',case when remaining<2 then null else gid end,'removed',1);
end $$;
revoke all on function public.remove_meal_from_group(uuid) from public,anon,authenticated;
grant execute on function public.remove_meal_from_group(uuid) to authenticated,service_role;

-- Split back into separate meals. Safe to repeat.
create function public.split_meal_group(p_group_id uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare n int;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501'; end if;
 delete from public.meal_groups where id=p_group_id and user_id=auth.uid();
 get diagnostics n = row_count;
 return jsonb_build_object('ok',true,'split',n>0);
end $$;
revoke all on function public.split_meal_group(uuid) from public,anon,authenticated;
grant execute on function public.split_meal_group(uuid) to authenticated,service_role;

-- Owner allowlist (both maps): 0176 maps plus the two new group tables.
create or replace function public.owner_mcp_table_columns(p_table text)returns text[]
language sql immutable set search_path=public,pg_temp as $$
 select case p_table
  when 'profiles' then array['id','handle','role','created_at','hints_seen','identify_provider','avatar_media_id','default_visibility','display_name','avatar_large_px','avatar_size_media_id','group_suggestions_enabled','group_notify']
  when 'posts' then array['id','user_id','caption','eaten_at','visibility','status','created_at','fail_reason','analysis_initialized_at','active_job_id','search_tsv','needs_input','servings','render_time_zone','agent_token_id','identify_model','identify_host','pending_items','deleted_at','summary_comment_id','open_identify_failed','removal_analysis_base','share_code','author_locale','source_post_id','save_as_meal','question','show_on_map']
  when 'post_media' then array['id','post_id','storage_path','position','width','height','kind','phash','not_eaten','mirror_revision']
  when 'post_items' then array['id','post_id','name','portion_text','portion_grams','confidence','source','created_at','superseded_at','supersedes','not_eaten_grams','count_text','not_eaten_count_text','gtin','not_eaten_calories']
  when 'item_nutrition' then array['post_item_id','calories','protein_g','carbs_g','fat_g','fibre_g','sugar_g','sodium_mg','micronutrients','source_ref','food_category','record_description','record_data_type','resolution','name_ja']
  when 'post_comments' then array['id','post_id','author','body','created_at','reverted_at','message']
  when 'post_feedback' then array['post_id','user_id','verdict','created_at','model_comment_id','item_fingerprint']
  when 'jobs' then array['id','post_id','kind','priority','status','attempts','created_at','started_at','finished_at','error','run_after','payload']
  when 'fdc_cache' then array['query','response','fetched_at']
  when 'post_locations' then array['post_id','lat','lng','accuracy_m','captured_at']
  when 'model_calls' then array['id','post_id','kind','started_at','duration_ms','input_tokens','output_tokens','request_text','response_text','fdc_id','error','model','host','reference_ref']
  when 'intake_logs' then array['id','user_id','kind','amount','logged_at','created_at','ml','label','post_id','source','post_item_id']
  when 'post_upload_drafts' then array['id','user_id','caption','eaten_at','shots','location','cleanup_job_id','published','created_at','save_as_meal','render_time_zone','not_eaten_position','not_eaten_positions','audience','author_locale','upload_generation','show_on_map']
  when 'barcode_corrections' then array['id','gtin','user_id','name','pack_amount','pack_unit','serving_amount','serving_unit','per_100','source','created_at','updated_at']
  when 'label_readings' then array['id','user_id','photo_path','reading','created_at']
  when 'saved_meals' then array['id','user_id','name','source_post_id','items','created_at','last_logged_at','drinks']
  when 'post_photo_attachments' then array['id','post_id','user_id','stage_path','target_path','position','not_eaten','cleanup_job_id','media_id','created_at']
  when 'agent_tokens' then array['id','user_id','name','token_last4','created_at','last_used_at','revoked_at','mode','access_kind','expires_at']
  when 'agent_activity' then array['id','token_id','user_id','action','post_id','meal_count','created_at']
  when 'food_post_operations' then array['operation_id','user_id','cancelled','post_id','created_at']
  when 'copy_post_operations' then array['operation_id','user_id','source_id','saved','eaten_at','cancelled','post_id','last_logged','created_at']
  when 'drink_post_operations' then array['operation_id','user_id','kind','upload_id','post_id','cancelled','created_at']
  when 'sugar_total_backfill_0050' then array['post_item_id','previous_sugar_g','applied_sugar_g']
  when 'upload_failures' then array['id','user_id','created_at','post_id','kind','stage','status','detail','bytes','mime','user_agent']
  when 'retention_summary' then array['id','ran_at','table_name','rule','day','kind','deleted']
  when 'freeze_reports' then array['id','user_id','created_at','events','user_agent','build','camera_permission']
  when 'jp_foods' then array['food_number','name_ja','food_group','name_ja_2015','name_en','name_en_source','identity_status','refuse_percent','nutrients','raw_values','source_manifest','imported_at']
  when 'follows' then array['follower_id','followee_id','status','created_at','accepted_at']
  when 'meal_share_links' then array['post_id','enabled','show_name','created_at','replaced_at']
  when 'saved_copy_repair_receipts' then array['post_id','intent','repaired_state']
  when 'media_r2_copy' then array['path','bytes','verified_at']
  when 'public_audience_notices' then array['user_id','shown_at']
  when 'anonymous_meal_reservations' then array['user_id','post_id','created_at']
  when 'meal_reports' then array['id','request_id','post_id','user_id','outbox_id','kind','target_item_id','reason','note','model_comment_id','fingerprint','snapshot','created_at']
  when 'meal_groups' then array['id','user_id','caption_override','dismissed_at','created_at','updated_at']
  when 'meal_group_posts' then array['group_id','post_id','user_id','position','added_at']
  when 'meal_group_questions' then array['id','user_id','anchor_post_id','post_ids','last_photo_at','due_at','sent_at','answered_at','created_at','updated_at']
  when 'meal_group_dismissals' then array['user_id','anchor_post_id','dismissed_at']
  when 'share_tokens' then array['sharer_id','target_kind','target_id','target_private','created_at']
  when 'share_attributions' then array['new_user_id','sharer_id','target_kind','target_id','target_private','created_at']
  when 'official_example_accounts' then array['user_id','enabled']
  when 'official_example_meals' then array['post_id','user_id']
  when 'official_example_photo_credits' then array['media_id','author','source_url','licence','licence_url']
  when 'admin_content_audit' then array['id','actor_id','actor_kind','target_id','surface','action','object_id','request_nonce','role_before','role_after','viewed_at','agent_token_id','tool']
  when 'post_photo_screens' then array['media_id','post_id','generation','verdict','released','decided_at']
  when 'photo_screen_inspections' then array['id','actor_id','post_id','media_id','generation','created_at','expires_at','used_action','used_at']
  when 'photo_screen_decisions' then array['id','actor_id','post_id','media_id','generation','action','verdict','inspection_id','created_at']
  when 'share_follow_opt_outs' then array['follower_id','followee_id']
  when 'r2_primary_staging_retry' then array['path','created_at','attempts','last_error','last_attempt_at']
  when 'post_likes' then array['post_id','user_id','created_at']
  when 'post_replies' then array['id','post_id','user_id','body','created_at']
  when 'meal_daily_statistics' then array['post_id','day','views','link_opens']
  when 'handle_history' then array['old_handle','user_id','changed_at']
  else null end
$$;
revoke all on function public.owner_mcp_table_columns(text)from public,anon,authenticated,service_role;
create or replace function public.owner_mcp_table_order(p_table text)returns text[]
language sql immutable set search_path=public,pg_temp as $$
 select case p_table
  when 'profiles' then array['id']
  when 'posts' then array['id']
  when 'post_media' then array['id']
  when 'post_items' then array['id']
  when 'item_nutrition' then array['post_item_id']
  when 'post_comments' then array['id']
  when 'post_feedback' then array['post_id','user_id']
  when 'jobs' then array['id']
  when 'fdc_cache' then array['query']
  when 'post_locations' then array['post_id']
  when 'model_calls' then array['id']
  when 'intake_logs' then array['id']
  when 'post_upload_drafts' then array['id']
  when 'barcode_corrections' then array['id']
  when 'label_readings' then array['id']
  when 'saved_meals' then array['id']
  when 'post_photo_attachments' then array['id']
  when 'agent_tokens' then array['id']
  when 'agent_activity' then array['id']
  when 'food_post_operations' then array['operation_id']
  when 'copy_post_operations' then array['operation_id']
  when 'drink_post_operations' then array['operation_id']
  when 'sugar_total_backfill_0050' then array['post_item_id']
  when 'upload_failures' then array['id']
  when 'retention_summary' then array['id']
  when 'freeze_reports' then array['id']
  when 'jp_foods' then array['food_number']
  when 'follows' then array['follower_id','followee_id']
  when 'meal_share_links' then array['post_id']
  when 'saved_copy_repair_receipts' then array['post_id']
  when 'media_r2_copy' then array['path']
  when 'public_audience_notices' then array['user_id']
  when 'anonymous_meal_reservations' then array['user_id']
  when 'meal_reports' then array['id']
  when 'meal_groups' then array['id']
  when 'meal_group_posts' then array['group_id','post_id']
  when 'meal_group_questions' then array['id']
  when 'meal_group_dismissals' then array['user_id','anchor_post_id']
  when 'share_tokens' then array['created_at','hash']
  when 'share_attributions' then array['new_user_id']
  when 'official_example_accounts' then array['user_id']
  when 'official_example_meals' then array['post_id']
  when 'official_example_photo_credits' then array['media_id']
  when 'admin_content_audit' then array['id']
  when 'post_photo_screens' then array['media_id']
  when 'photo_screen_inspections' then array['id']
  when 'photo_screen_decisions' then array['id']
  when 'share_follow_opt_outs' then array['follower_id','followee_id']
  when 'r2_primary_staging_retry' then array['path']
  when 'post_likes' then array['post_id','user_id']
  when 'post_replies' then array['id']
  when 'meal_daily_statistics' then array['post_id','day']
  when 'handle_history' then array['old_handle']
  else null end
$$;
revoke all on function public.owner_mcp_table_order(text)from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
