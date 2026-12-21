-- #1810 Part 2 rollback: reverses migrations 0181-0192.
-- Run this BEFORE or together with the previous build (one transaction): it
-- restores the old delete_post and restore_post (0036), so once the old build
-- is back one photo's delete deletes only that photo, never its old group.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

-- 0191: restore per-photo public_meal_ids (pre-card), so old builds' front page works after rollback.
drop index if exists public.posts_public_meal_page_idx;
drop function if exists public.public_meal_ids(timestamptz, uuid, integer, uuid[]);
create or replace function public.public_meal_ids(p_before_eaten timestamptz default null,p_before_id uuid default null,p_limit integer default 12,p_excluded_ids uuid[] default null)
returns table(id uuid,eaten_at timestamptz,has_more boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
 if p_limit is null or p_limit<1 or p_limit>12 or(p_before_eaten is null)<>(p_before_id is null)
 or cardinality(p_excluded_ids)>12 or array_position(p_excluded_ids,null)is not null
 or(p_excluded_ids is null and p_before_eaten is not null)then raise exception 'Invalid public meal page'using errcode='22023';end if;
 return query with eligible as materialized(
  select p.id,p.user_id,p.eaten_at,exists(select 1 from public.official_example_meals e where e.post_id=p.id)as example,
   row_number()over(partition by p.user_id order by p.eaten_at desc,p.id desc)as person_position
  from public.posts p where public.photo_screen_allows(p.id,null) and p.visibility='everyone'and p.status='ready'and p.deleted_at is null
   and p.eaten_at<=now()+interval '5 minutes'
   and exists(select 1 from public.post_media m where m.post_id=p.id and m.kind='photo')
   and((not exists(select 1 from public.official_example_meals e where e.post_id=p.id)and not exists(select 1 from public.official_example_accounts a where a.user_id=p.user_id))or public.official_example_ready(p.id))
 ),real_page as(
  select e.id,e.eaten_at,false as example from eligible e where not e.example
   and(p_excluded_ids is not null or e.person_position<=2)
   and(p_excluded_ids is null or not(e.id=any(p_excluded_ids)))
   and(p_before_eaten is null or(e.eaten_at,e.id)<(p_before_eaten,p_before_id))
  order by e.eaten_at desc,e.id desc limit p_limit
 ),example_page as(
  select e.id,e.eaten_at,true as example from eligible e where e.example and p_excluded_ids is null
  order by e.eaten_at desc,e.id desc limit greatest(p_limit-(select count(*)::integer from real_page),0)
 ),selected as(select * from real_page union all select * from example_page),more as(
  select exists(select 1 from eligible e where not e.example and not exists(select 1 from selected s where s.id=e.id)
   and(p_excluded_ids is null or not(e.id=any(p_excluded_ids)))
   and(p_before_eaten is null or(e.eaten_at,e.id)<(p_before_eaten,p_before_id)))as present
 )select s.id,s.eaten_at,m.present from selected s cross join more m order by s.example,s.eaten_at desc,s.id desc;
end $$;
revoke all on function public.public_meal_ids(timestamptz,uuid,integer,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.public_meal_ids(timestamptz,uuid,integer,uuid[]) to anon,authenticated,service_role;

-- 0192: auto-join ack and join_meal_group cap/idempotency patch (0190 join body reverted below).
drop function if exists public.ack_meal_group_auto_join(uuid);
do $rollback_0192$ begin
 if exists(select 1 from information_schema.tables where table_schema='public' and table_name='meal_group_posts') then
  alter table public.meal_group_posts drop column if exists auto_join_pending;
 end if;
end $rollback_0192$;

-- 0193: prune trigger must drop before the function.
drop trigger if exists meal_group_posts_prune_empty on public.meal_group_posts;
drop function if exists public.meal_group_prune_empty_group();

-- 0190: notification claims, caps, batch social cards (before tearing down 0181–0189).
do $rollback_0190$ begin
 if exists(select 1 from information_schema.tables where table_schema='public' and table_name='meal_group_questions') then
  alter table public.meal_group_questions drop column if exists send_claimed_at;
  alter table public.meal_group_questions drop column if exists push_attempts;
  alter table public.meal_group_questions drop column if exists push_outcome;
 end if;
end $rollback_0190$;
drop function if exists public.record_meal_group_push_result(uuid, integer, boolean, integer);
drop function if exists public.read_social_cards_for_posts(uuid[]);
drop function if exists public.claim_due_meal_group_notification();
drop function if exists public.release_meal_group_notification_claim(uuid);
drop function if exists public.profile_meal_group_count_reduction(uuid);
drop function if exists public.meal_group_max_members();

-- 0189: drop the group-aware visibility and time writers.
drop function if exists public.set_meal_visibility(uuid,text);
drop function if exists public.shift_meal_eaten_at(uuid,timestamptz,text);

-- 0188: restore the 0137 per-post share link reader; drop whole-meal share links.
create or replace function public.read_meal_share_link(p_sha256 text) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object(
    'id',p.id,'caption',case when l.show_name then p.caption else public.hide_shared_handle(p.caption,author.handle) end,'eaten_at',p.eaten_at,
    'show_name',l.show_name,
    'handle',case when l.show_name then author.handle else null end,
    'avatar_url',case when l.show_name and author.avatar_media_id is not null
      then '/a/'||author.avatar_media_id::text||'_'||author.avatar_secret||'.webp' else null end,
    'photos',coalesce((select jsonb_agg(jsonb_build_object('media_id',m.id,'width',m.width,'height',m.height)order by m.position,m.id)
      from public.post_media m where m.post_id=p.id and m.kind='photo'),'[]'::jsonb),
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'name',case when l.show_name then i.name else public.hide_shared_handle(i.name,author.handle) end,'portion_text',i.portion_text,'portion_grams',i.portion_grams,
      'calories',n.calories,'protein_g',n.protein_g,'carbs_g',n.carbs_g,'fat_g',n.fat_g,
      'fibre_g',n.fibre_g,'sugar_g',n.sugar_g,'sodium_mg',n.sodium_mg,
      'micronutrients','[]'::jsonb,'not_eaten_grams',i.not_eaten_grams,
      'not_eaten_calories',i.not_eaten_calories,'not_eaten_count_text',i.not_eaten_count_text,
      'count_text',i.count_text
    )order by i.created_at,i.id)from public.post_items i left join public.item_nutrition n on n.post_item_id=i.id
      where i.post_id=p.id and i.superseded_at is null),'[]'::jsonb)
  )from public.meal_share_links l join public.posts p on p.id=l.post_id
    join public.profiles author on author.id=p.user_id
    where public.photo_screen_allows(p.id,null) and l.secret_sha256=p_sha256 and l.enabled and p.deleted_at is null and p.status='ready'
$$;
revoke all on function public.read_meal_share_link(text) from public,anon,authenticated,service_role;
grant execute on function public.read_meal_share_link(text) to service_role;
drop function if exists public.meal_group_share_details(uuid);
drop function if exists public.owner_meal_group_link_cipher(uuid,uuid);
drop function if exists public.configure_meal_group_share_link(uuid,uuid,boolean,boolean);
drop function if exists public.replace_meal_group_share_link(uuid,uuid,text,text,text,boolean);
drop table if exists public.meal_group_share_links;

-- 0187: restore the 0175 owner agent tools; drop service-only group links.
create or replace function public.owner_mcp_list_meals(p_actor uuid,p_token uuid,p_tool text,p_user uuid default null,p_from timestamptz default null,p_until timestamptz default null,p_visibility text default null,p_status text default null,p_page integer default 1,p_limit integer default 50)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb; total bigint;
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_limit is null or p_limit<1 or p_limit>100 or p_page is null or p_page<1 or p_page>100000 then raise exception 'Unavailable'using errcode='22023';end if;
 if p_from is not null and p_until is not null and p_until<p_from then raise exception 'Unavailable'using errcode='22023';end if;
 if p_visibility is not null and p_visibility not in('only_me','followers','everyone')then raise exception 'Unavailable'using errcode='22023';end if;
 if p_status is not null and p_status not in('queued','processing','needs_input','ready','failed')then raise exception 'Unavailable'using errcode='22023';end if;
 if p_user is not null and not exists(select 1 from public.profiles where id=p_user)then raise exception 'Unavailable'using errcode='42501';end if;
 perform public.admin_record_open(p_actor,p_user,'meals',null,null);
 select count(*)::bigint into total from public.posts p where p.deleted_at is null and public.photo_screen_allows(p.id,p_actor)
  and(p_user is null or p.user_id=p_user)and(p_from is null or p.eaten_at>=p_from)and(p_until is null or p.eaten_at<p_until)
  and(p_visibility is null or p.visibility=p_visibility)and(p_status is null or p.status=p_status);
 select jsonb_build_object('total',total,'page',p_page,'limit',p_limit,
  'meals',coalesce((select jsonb_agg(public.admin_post_content(page.id)order by page.eaten_at desc,page.id desc)from(
   select p.id,p.eaten_at from public.posts p where p.deleted_at is null and public.photo_screen_allows(p.id,p_actor)
    and(p_user is null or p.user_id=p_user)and(p_from is null or p.eaten_at>=p_from)and(p_until is null or p.eaten_at<p_until)
    and(p_visibility is null or p.visibility=p_visibility)and(p_status is null or p.status=p_status)
   order by p.eaten_at desc,p.id desc limit p_limit offset((p_page-1)::bigint*p_limit)
  )page),'[]'::jsonb))into result;
 return result;
end$$;
revoke all on function public.owner_mcp_list_meals(uuid,uuid,text,uuid,timestamptz,timestamptz,text,text,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_list_meals(uuid,uuid,text,uuid,timestamptz,timestamptz,text,text,integer,integer) to service_role;
create or replace function public.owner_mcp_get_meal(p_actor uuid,p_token uuid,p_tool text,p_post uuid)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare content jsonb; post jsonb; extra jsonb;
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_post is null then raise exception 'Unavailable'using errcode='22023';end if;
 content:=public.admin_read_content(p_actor,'meal',null,p_post,null,null,12);
 post:=content->'posts'->0;
 if post is null or jsonb_typeof(post)='null' then raise exception 'Unavailable'using errcode='42501';end if;
 select jsonb_build_object(
  'comments',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'author',c.author,'body',c.body,'message',c.message,'created_at',c.created_at,'reverted_at',c.reverted_at)order by c.created_at,c.id)from public.post_comments c where c.post_id=p_post),'[]'::jsonb),
  'replies',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'user_id',r.user_id,'body',r.body,'created_at',r.created_at)order by r.created_at,r.id)from public.post_replies r where r.post_id=p_post),'[]'::jsonb),
  'likes',coalesce((select jsonb_agg(jsonb_build_object('user_id',l.user_id,'created_at',l.created_at)order by l.created_at,l.user_id)from public.post_likes l where l.post_id=p_post),'[]'::jsonb),
  'model_calls',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'kind',m.kind,'started_at',m.started_at,'duration_ms',m.duration_ms,'input_tokens',m.input_tokens,'output_tokens',m.output_tokens,'model',m.model,'host',m.host,'fdc_id',m.fdc_id,'reference_ref',m.reference_ref,'error',m.error)order by m.started_at,m.id)from public.model_calls m where m.post_id=p_post),'[]'::jsonb)
 )into extra;
 return post||extra;
end$$;
revoke all on function public.owner_mcp_get_meal(uuid,uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_get_meal(uuid,uuid,text,uuid) to service_role;
create or replace function public.owner_mcp_get_feed(p_actor uuid,p_token uuid,p_tool text,p_target uuid,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 20)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_limit is null or p_limit<1 or p_limit>50 then raise exception 'Unavailable'using errcode='22023';end if;
 return public.admin_read_content(p_actor,'feed',p_target,null,p_before,p_before_id,p_limit);
end$$;
revoke all on function public.owner_mcp_get_feed(uuid,uuid,text,uuid,timestamptz,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_get_feed(uuid,uuid,text,uuid,timestamptz,uuid,integer) to service_role;
drop function if exists public.owner_meal_group_links(uuid[]);

-- 0186: restore the 0173 map reader.
create or replace function public.map_my_places() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); result jsonb;
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 with located as (
  select p.id, p.user_id, p.caption, p.eaten_at, l.lat, l.lng,
    public.map_area_id(l.lat,l.lng) as area_id
  from public.posts p
  join public.post_locations l on l.post_id=p.id
  where p.user_id=uid and p.deleted_at is null and p.status='ready'
 ), grouped as (
  select g.area_id, count(*)::integer as meal_count,
    min(g.lat) as sample_lat, min(g.lng) as sample_lng,
    max(g.eaten_at) as newest
  from located g group by g.area_id
 )
 select jsonb_build_object(
  'places', coalesce((
   select jsonb_agg(jsonb_build_object(
    'id', gr.area_id,
    'lat', c.lat,
    'lng', c.lng,
    'count', gr.meal_count,
    'meals', (
     select jsonb_agg(jsonb_build_object(
      'id', p.id,
      'caption', p.caption,
      'eaten_at', p.eaten_at,
      'kcal', (select sum(n.calories) from public.current_post_items i
        join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p.id)
     ) order by p.eaten_at desc, p.id desc)
     from public.posts p where p.id in (select id from located where area_id=gr.area_id)
    )
   ) order by gr.newest desc, gr.area_id)
   from grouped gr
   cross join lateral public.map_area_center(gr.sample_lat,gr.sample_lng) c
  ), '[]'::jsonb),
  'noLocation', (
   select count(*)::integer from public.posts p
   where p.user_id=uid and p.deleted_at is null and p.status='ready'
     and not exists(select 1 from public.post_locations l where l.post_id=p.id)
  )
 ) into result;
 return result;
end $$;
revoke all on function public.map_my_places() from public,anon;
grant execute on function public.map_my_places() to authenticated,service_role;

-- 0185 and 0184: drop the group notification reader and public group links.
drop function if exists public.read_meal_group_notifications();
drop function if exists public.public_meal_group_links(uuid[]);

-- 0183: drop suggestion settings, questions, dismissals, trigger and functions.
drop trigger if exists meal_group_posts_answered on public.meal_group_posts;
drop function if exists public.meal_group_posts_answered();
drop function if exists public.set_meal_group_settings(boolean,boolean);
drop function if exists public.mark_meal_group_notification_sent(uuid);
drop function if exists public.due_meal_group_notifications(int);
drop function if exists public.answer_meal_group_question(uuid);
drop function if exists public.day_meal_group_suggestion(date,text);
drop function if exists public.dismiss_meal_group_suggestion(uuid);
drop function if exists public.suggest_meal_group(uuid,text);
drop function if exists public.meal_group_sitting(uuid,uuid,text);
drop table if exists public.meal_group_dismissals;
drop table if exists public.meal_group_questions;
alter table public.profiles drop column if exists group_notify;
alter table public.profiles drop column if exists group_suggestions_enabled;

-- 0182: restore the 0036 delete_post and restore_post before the old build runs.
create or replace function public.delete_post(p_post_id uuid,p_paths text[]) returns boolean
language sql security invoker set search_path=public,pg_temp as $$ select public.owner_remove_post_data('delete',p_post_id,p_paths) $$;
revoke all on function public.delete_post(uuid,text[]) from public,anon;
grant execute on function public.delete_post(uuid,text[]) to authenticated;
create or replace function public.restore_post(p_post_id uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 update public.posts set deleted_at=null where id=p_post_id and user_id=auth.uid() and deleted_at>now()-interval '30 days';
 return found;
end $$;
revoke all on function public.restore_post(uuid) from public,anon;
grant execute on function public.restore_post(uuid) to authenticated;

-- 0181: drop the group tables and functions; restore the 0176 owner maps.
drop function if exists public.split_meal_group(uuid, text);
drop function if exists public.split_meal_group(uuid);
drop function if exists public.remove_meal_from_group(uuid);
drop function if exists public.join_meal_group(uuid,uuid,text);
drop function if exists public.group_meals(uuid[],text);
drop function if exists public.meal_group_can_link(uuid[],text);
drop function if exists public.meal_group_distance_m(double precision,double precision,double precision,double precision);
drop function if exists public.meal_group_distance_metres();
drop table if exists public.meal_group_share_links cascade;
drop table if exists public.meal_group_dismissals cascade;
drop table if exists public.meal_group_questions cascade;
drop table if exists public.meal_group_posts cascade;
drop table if exists public.meal_groups cascade;
-- 0176_remove_retired_paths.sql owner maps (pre-0181); production rollback must not leave group tables in SQL allowlists.
create or replace function public.owner_mcp_table_columns(p_table text)returns text[]
language sql immutable set search_path=public,pg_temp as $$
 select case p_table
  when 'profiles' then array['id','handle','role','created_at','hints_seen','identify_provider','avatar_media_id','default_visibility','display_name','avatar_large_px','avatar_size_media_id']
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
revoke all on function public.owner_mcp_table_columns(text) from public,anon,authenticated,service_role;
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
revoke all on function public.owner_mcp_table_order(text) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
