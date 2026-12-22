-- #1917 design follow-up (Round 106): photo-scoped comments, app-open guard for group notify.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';

alter table public.profiles add column if not exists app_open_at timestamptz;

alter table public.post_comments add column if not exists media_id uuid references public.post_media(id) on delete set null;

create index if not exists post_comments_media_id_idx on public.post_comments(media_id) where media_id is not null;

create or replace function public.touch_app_presence()
returns timestamptz
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid := auth.uid(); touched timestamptz;
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 touched := clock_timestamp();
 update public.profiles set app_open_at = touched where id = uid;
 return touched;
end $$;
revoke all on function public.touch_app_presence() from public,anon;
grant execute on function public.touch_app_presence() to authenticated;

create or replace function public.append_post_comment(p_post_id uuid,p_user_id uuid,p_text text,p_media_id uuid default null)
returns public.post_comments language plpgsql security definer set search_path=public,pg_temp as $$
declare result public.post_comments;
begin
 perform 1 from public.posts where id=p_post_id and user_id=p_user_id for update;
 if not found then raise exception 'Post not found' using errcode='42501'; end if;
 if p_text is null or length(btrim(p_text))=0 or length(p_text)>4000 then raise exception 'Invalid comment' using errcode='22023'; end if;
 if p_media_id is not null and not exists(
  select 1 from public.post_media m where m.id=p_media_id and m.kind='photo'
   and m.post_id in (select mgp.post_id from public.meal_group_posts mgp where mgp.group_id in (
    select gp.group_id from public.meal_group_posts gp where gp.post_id=p_post_id
   ) union select p_post_id)
 ) then raise exception 'Invalid photo' using errcode='22023'; end if;
 insert into public.post_comments(post_id,author,body,media_id) values(p_post_id,'user',btrim(p_text),p_media_id) returning * into result;
 if (select analysis_initialized_at is null from public.posts where id=p_post_id)
  and exists (select 1 from public.jobs j where j.post_id=p_post_id and j.kind='analyze'
    and j.status in ('queued','running') and j.error='fdc: unavailable') then
  return result;
 end if;
 insert into public.jobs(post_id,kind,priority,status)
 select p_post_id,'correct',100,'queued' where not exists (
  select 1 from public.jobs where post_id=p_post_id and kind='correct' and
   (status='queued' or (status='running' and not coalesce((payload->>'correction_applied')::boolean,false)))
 );
 update public.posts set status='queued',fail_reason=null where id=p_post_id;
 return result;
end $$;
revoke all on function public.append_post_comment(uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.append_post_comment(uuid,uuid,text,uuid) to service_role;

-- Rolling-deploy compat: tests and older callers use the 3-arg form.
create or replace function public.append_post_comment(p_post_id uuid,p_user_id uuid,p_text text)
returns public.post_comments
language sql security definer set search_path=public,pg_temp as $$
 select public.append_post_comment(p_post_id,p_user_id,p_text,null::uuid);
$$;
revoke all on function public.append_post_comment(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.append_post_comment(uuid,uuid,text) to service_role;

create or replace function public.claim_due_meal_group_notification() returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare picked uuid; r public.meal_group_questions%rowtype;
begin
 select q.id into picked from public.meal_group_questions q
  join public.profiles p on p.id = q.user_id
  where p.group_notify is true and q.sent_at is null and q.answered_at is null and q.due_at <= clock_timestamp()
   and q.created_at <= clock_timestamp() - interval '30 minutes'
   and cardinality(q.post_ids) >= 3
   and not exists (select 1 from public.meal_group_posts gp where gp.post_id = any (q.post_ids))
   and not exists (select 1 from public.meal_group_dismissals d where d.user_id = q.user_id and d.anchor_post_id = q.anchor_post_id)
   and not exists (select 1 from public.posts x where x.id = any (q.post_ids) and (x.deleted_at is not null or x.status <> 'ready'))
   and q.push_outcome is null
   and q.push_attempts < 3
   and (q.send_claimed_at is null or q.send_claimed_at < clock_timestamp() - interval '15 minutes')
   and (p.app_open_at is null or p.app_open_at < clock_timestamp() - interval '90 seconds')
  order by q.due_at, q.id
  for update of q skip locked
  limit 1;
 if picked is null then return null; end if;
 update public.meal_group_questions q
  set send_claimed_at = clock_timestamp(), updated_at = clock_timestamp()
  where q.id = picked and q.sent_at is null
  returning q.* into r;
 if not found then return null; end if;
 return jsonb_build_object(
  'id', r.id, 'user_id', r.user_id, 'anchor_post_id', r.anchor_post_id,
  'post_ids', to_jsonb(r.post_ids), 'last_photo_at', r.last_photo_at, 'due_at', r.due_at);
end $$;

alter table public.post_replies add column if not exists media_id uuid references public.post_media(id) on delete set null;
create index if not exists post_replies_media_id_idx on public.post_replies(media_id) where media_id is not null;

create or replace function public.add_meal_reply(p_post_id uuid, p_body text, p_media_id uuid default null) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid(); reply uuid;
begin
 if actor is null or not public.can_view_post(p_post_id) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 if p_body is null or char_length(p_body) not between 1 and 1000 or p_body !~ '[^[:space:]]' then
  raise exception 'Invalid comment' using errcode='22023';
 end if;
 if p_media_id is not null and not exists(
  select 1 from public.post_media m where m.id=p_media_id and m.kind='photo'
   and m.post_id in (select mgp.post_id from public.meal_group_posts mgp where mgp.group_id in (
    select gp.group_id from public.meal_group_posts gp where gp.post_id=p_post_id
   ) union select p_post_id)
 ) then raise exception 'Invalid photo' using errcode='22023'; end if;
 if not public.user_hit(actor,'social_write') then
  raise exception 'Too many social writes' using errcode='PT429';
 end if;
 insert into public.post_replies(post_id,user_id,body,media_id) values(p_post_id,actor,p_body,p_media_id) returning id into reply;
 return reply;
end $$;

drop function if exists public.read_meal_replies(uuid,timestamptz,uuid,integer);

create or replace function public.read_meal_replies(p_post_id uuid,p_after_at timestamptz,p_after_id uuid,p_limit integer)
returns table(id uuid,handle text,body text,created_at timestamptz,can_delete boolean,media_id uuid)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid();
begin
 if actor is null or not public.can_view_post(p_post_id) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 if p_limit is null or p_limit not between 1 and 51 or (p_after_at is null)<>(p_after_id is null) then
  raise exception 'Invalid comment page' using errcode='22023';
 end if;
 return query select r.id,profile.handle,r.body,r.created_at,(r.user_id=actor or p.user_id=actor),r.media_id
 from public.post_replies r join public.posts p on p.id=r.post_id
 join public.profiles profile on profile.id=r.user_id
 where r.post_id=p_post_id
   and (p_after_at is null or (r.created_at,r.id)>(p_after_at,p_after_id))
 order by r.created_at,r.id limit p_limit;
end $$;

revoke all on function public.read_meal_replies(uuid,timestamptz,uuid,integer) from public,anon,authenticated;
grant execute on function public.read_meal_replies(uuid,timestamptz,uuid,integer) to authenticated;

create or replace function public.read_meal_reply_media_ids(p_post_id uuid)
returns setof uuid
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid();
begin
 if actor is null or not public.can_view_post(p_post_id) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 return query select distinct r.media_id from public.post_replies r
  where r.post_id=p_post_id and r.media_id is not null;
end $$;

revoke all on function public.add_meal_reply(uuid,text,uuid) from public,anon;
grant execute on function public.add_meal_reply(uuid,text,uuid) to authenticated;

revoke all on function public.read_meal_reply_media_ids(uuid) from public,anon;
grant execute on function public.read_meal_reply_media_ids(uuid) to authenticated;

drop function if exists public.add_meal_reply(uuid,text);

-- Owner allowlist (both maps): 0181 maps with post_replies.media_id.
create or replace function public.owner_mcp_table_columns(p_table text)returns text[]
language sql immutable set search_path=public,pg_temp as $$
 select case p_table
  when 'profiles' then array['id','handle','role','created_at','hints_seen','identify_provider','avatar_media_id','default_visibility','display_name','avatar_large_px','avatar_size_media_id','group_suggestions_enabled','group_notify']
  when 'posts' then array['id','user_id','caption','eaten_at','visibility','status','created_at','fail_reason','analysis_initialized_at','active_job_id','search_tsv','needs_input','servings','render_time_zone','agent_token_id','identify_model','identify_host','pending_items','deleted_at','summary_comment_id','open_identify_failed','removal_analysis_base','share_code','author_locale','source_post_id','save_as_meal','question','show_on_map']
  when 'post_media' then array['id','post_id','storage_path','position','width','height','kind','phash','not_eaten','mirror_revision']
  when 'post_items' then array['id','post_id','name','portion_text','portion_grams','confidence','source','created_at','superseded_at','supersedes','not_eaten_grams','count_text','not_eaten_count_text','gtin','not_eaten_calories']
  when 'item_nutrition' then array['post_item_id','calories','protein_g','carbs_g','fat_g','fibre_g','sugar_g','sodium_mg','micronutrients','source_ref','food_category','record_description','record_data_type','resolution','name_ja']
  when 'post_comments' then array['id','post_id','author','body','created_at','reverted_at','message','media_id']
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
  when 'post_replies' then array['id','post_id','user_id','body','media_id','created_at']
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