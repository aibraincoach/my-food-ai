begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
-- Exclude old writers before the absence check; retain the lock through DDL.
lock table public.freeze_reports in access exclusive mode;
-- #1368/#1500/#1489: after 0082/0084/0087. The composer_drink_readings table
-- and its 169 historical rows are kept on purpose (PM, Dec 20): the table is
-- closed to every API role rather than dropped, and only its old reader/writer
-- functions are removed. Production apply needs its separately ordered
-- snapshot and read-back.
do $$begin
 if exists(select 1 from public.freeze_reports where events @> '[{"name":"screen","value":"sign-in"}]'::jsonb) then
  raise exception 'Retired diagnostic events require an explicit data disposition before removal' using errcode='22023';
 end if;
end$$;
drop function if exists public.publish_photo_drink_operation(uuid,uuid,text,uuid,jsonb,text,timestamptz,jsonb,boolean,jsonb,jsonb,jsonb,text);
drop function if exists public.publish_photo_drink_operation(uuid,uuid,text,uuid,jsonb,text,timestamptz,jsonb,boolean,jsonb,text,jsonb,text);
drop function if exists public.publish_photo_drink_operation(uuid,uuid,text,uuid,jsonb,text,timestamptz,jsonb,boolean,jsonb,text,jsonb);
drop function if exists public.publish_composer_drinks(uuid,uuid,jsonb,text,timestamptz,jsonb,boolean,jsonb,jsonb,jsonb,text);
drop function if exists public.publish_composer_drinks(uuid,uuid,jsonb,text,timestamptz,jsonb,boolean,jsonb,text,jsonb);
drop function if exists public.correct_composer_drinks(uuid,uuid,jsonb,jsonb);
-- Keep the readings table, closed: no API role may read or write it, and row
-- security stays on. Account deletion still cascades through profiles.
revoke all on table public.composer_drink_readings from public, anon, authenticated, service_role;
alter table public.composer_drink_readings enable row level security;
-- #1841 follow-up: the kept table leaves the owner allowlist.
-- Redefine both maps exactly as in 0175, minus composer_drink_readings.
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
create or replace function public.freeze_report_events_valid(events jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  event jsonb;
  allowed constant jsonb := '{"page-load":[],"screen":["feed","post","days","search","profile","about","deleted","agents","admin","welcome","sign-up","handle","reset","other"],"visibility":["visible","hidden"],"update":["found","waiting","deferred","reloading"],"camera":["opening","ready","closed","failed:NotAllowedError","failed:NotFoundError","failed:NotReadableError","failed:OverconstrainedError","failed:AbortError","failed:SecurityError","failed:InvalidStateError","failed:NotSupportedError","failed:other"],"sheet":["capture-open","capture-close"]}'::jsonb;
  name text;
  stamp numeric;
begin
  if jsonb_typeof(events) is distinct from 'array' then return false; end if;
  if jsonb_array_length(events) > 20 then return false; end if;
  for event in select value from jsonb_array_elements(events) loop
    if jsonb_typeof(event) is distinct from 'object' then return false; end if;
    if event - array['t','name','value'] <> '{}'::jsonb then return false; end if;
    if jsonb_typeof(event->'t') is distinct from 'number' or jsonb_typeof(event->'name') is distinct from 'string' then return false; end if;
    stamp := (event->>'t')::numeric;
    if stamp < 0 or stamp > 8640000000000000 or mod(stamp,1) <> 0 then return false; end if;
    name := event->>'name';
    if not (allowed ? name) then return false; end if;
    if name = 'page-load' then
      if event ? 'value' then return false; end if;
    else
      if jsonb_typeof(event->'value') is distinct from 'string' then return false; end if;
      if not ((allowed->name) ? (event->>'value')) then return false; end if;
    end if;
  end loop;
  return true;
end;
$$;

notify pgrst,'reload schema';

commit;
