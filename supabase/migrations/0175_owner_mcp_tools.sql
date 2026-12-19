-- #1807 owner-only read-only MCP server: audited read tools over the admin
-- console readers plus bounded owner readers for overview, jobs and tables.
-- No write path exists here. 0174 added the owner token kind; this migration
-- records agent reads in the existing audit table and exposes service-only RPCs.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

-- Audit rows for agent reads carry the token and tool beside the existing actor,
-- target and surface columns. Existing console reads keep actor_kind='user'.
alter table public.admin_content_audit drop constraint if exists admin_content_audit_actor_kind_check;
alter table public.admin_content_audit add constraint admin_content_audit_actor_kind_check check(actor_kind in('user','migration','agent'));
alter table public.admin_content_audit drop constraint if exists admin_content_audit_surface_check;
alter table public.admin_content_audit add constraint admin_content_audit_surface_check check(surface in('person','feed','meal','comments','photo','people','trace','errors','overview','reports','access','audit','meals','jobs','tables','table'));
alter table public.admin_content_audit add column if not exists agent_token_id uuid references public.agent_tokens(id) on delete set null;
alter table public.admin_content_audit add column if not exists tool text;

-- The single audit writer used by console and owner reads. When the owner
-- wrapper has set the transaction-local token and tool, the one row is marked
-- as an agent read naming that token and tool; otherwise behaviour is unchanged.
create or replace function public.admin_record_open(p_actor uuid,p_target uuid,p_surface text,p_object uuid,p_request_nonce uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare recorded public.admin_content_audit;
 agent_token uuid:=nullif(current_setting('myfoodai.agent_token_id',true),'')::uuid;
 agent_tool text:=nullif(current_setting('myfoodai.agent_tool',true),'');
 expected_kind text:=case when agent_token is null then 'user' else 'agent' end;
begin
 perform public.require_admin_actor(p_actor);
 if agent_token is not null then
  if agent_tool is null or char_length(agent_tool) not between 1 and 64 then raise exception 'Unavailable' using errcode='42501';end if;
  if not exists(select 1 from public.agent_tokens t where t.id=agent_token and t.user_id=p_actor and t.access_kind='owner' and t.mode='read_only' and t.revoked_at is null and t.expires_at is null)then raise exception 'Unavailable' using errcode='42501';end if;
 end if;
 if p_surface not in('person','feed','meal','comments','photo','people','trace','errors','overview','reports','access','audit','meals','jobs','tables','table')then
  raise exception 'Unavailable'using errcode='22023';
 end if;
 if p_surface in('meal','comments','photo','trace')or(p_surface='reports'and p_object is not null)then
  select user_id into p_target from public.posts where id=p_object and(p_surface='reports'or deleted_at is null);
 end if;
 if p_surface in('person','feed','meal','comments','photo','trace')and(p_target is null or not exists(select 1 from public.profiles where id=p_target))then
  raise exception 'Unavailable'using errcode='42501';
 end if;
 if p_request_nonce is not null then
  select *into recorded from public.admin_content_audit where request_nonce=p_request_nonce;
  if found then
   if recorded.actor_id is distinct from p_actor or recorded.target_id is distinct from p_target
    or recorded.surface is distinct from p_surface or recorded.object_id is distinct from p_object
    or recorded.actor_kind<>expected_kind or recorded.action<>'view'then
    raise exception 'Unavailable'using errcode='22023';
   end if;
   return;
  end if;
 end if;
 insert into public.admin_content_audit(actor_id,actor_kind,target_id,surface,action,object_id,request_nonce,agent_token_id,tool)
 values(p_actor,expected_kind,p_target,p_surface,'view',p_object,p_request_nonce,agent_token,agent_tool)
 on conflict(request_nonce)where request_nonce is not null do nothing;
 if p_request_nonce is not null then
  select *into recorded from public.admin_content_audit where request_nonce=p_request_nonce;
  if not found or recorded.actor_id is distinct from p_actor or recorded.target_id is distinct from p_target
   or recorded.surface is distinct from p_surface or recorded.object_id is distinct from p_object
   or recorded.actor_kind<>expected_kind or recorded.action<>'view'then
   raise exception 'Unavailable'using errcode='22023';
  end if;
 end if;
end$$;

create or replace function public.admin_read_audit(p_actor uuid,p_before timestamptz default null,p_before_id bigint default null,p_limit integer default 50)returns setof public.admin_content_audit language plpgsql security definer set search_path=public,pg_temp as $$
declare agent_token uuid:=nullif(current_setting('myfoodai.agent_token_id',true),'')::uuid;
 agent_tool text:=nullif(current_setting('myfoodai.agent_tool',true),'');
begin
 perform public.require_admin_actor(p_actor);
 insert into public.admin_content_audit(actor_id,actor_kind,target_id,surface,action,agent_token_id,tool)
 values(p_actor,case when agent_token is null then 'user' else 'agent' end,p_actor,'audit','view',agent_token,agent_tool);
 if p_limit is null or p_limit<1 or p_limit>100 or((p_before is null)<>(p_before_id is null))then raise exception 'Unavailable'using errcode='22023';end if;
 return query select *from public.admin_content_audit where p_before is null or(viewed_at,id)<(p_before,p_before_id)order by viewed_at desc,id desc limit p_limit+1;
end$$;

-- The Audit page shows console looks and agent reads beside each other; agent
-- rows carry actor_kind='agent', the tool name and the connection name.
create or replace function public.admin_console_audit(p_actor uuid,p_search text,p_page integer,p_request_nonce uuid default null)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;begin
 perform public.admin_record_open(p_actor,null,'audit',null,p_request_nonce);
 if p_search is null or length(p_search)>120 or p_page is null or p_page<1 or p_page>100000 then raise exception 'Unavailable'using errcode='22023';end if;
 with entries as materialized(select a.id::text,a.viewed_at,a.actor_id,a.target_id,a.surface,a.actor_kind,a.tool,coalesce(token.name,'')token_name,a.agent_token_id,
  coalesce(actor.display_name,actor.handle,a.actor_id::text)admin,actor.handle admin_handle,target.handle person_handle
 from public.admin_content_audit a left join public.profiles actor on actor.id=a.actor_id left join public.profiles target on target.id=a.target_id
 left join public.agent_tokens token on token.id=a.agent_token_id
 where a.action='view' and(a.surface in('person','feed')or a.actor_kind='agent')
 and(p_search='' or position(lower(p_search)in lower(coalesce(actor.handle,'')||' '||coalesce(actor.display_name,'')||' '||coalesce(target.handle,'')||' '||coalesce(target.display_name,'')||' '||coalesce(a.tool,'')||' '||coalesce(token.name,'')))>0)),page as(select *from entries order by viewed_at desc,id::bigint desc limit 50 offset((p_page-1)::bigint*50))
 select jsonb_build_object('total',(select count(*)from entries),'entries',coalesce((select jsonb_agg(to_jsonb(page)order by viewed_at desc,id::bigint desc)from page),'[]'))into result;return result;
end$$;

-- Validates the owner token and live admin/owner role, then marks the current
-- transaction for admin_record_open. The statement timeout bounds every call.
create function public.owner_mcp_set_context(p_actor uuid,p_token uuid,p_tool text)returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if p_actor is null or p_token is null or p_tool is null or char_length(p_tool) not between 1 and 64 then raise exception 'Unavailable'using errcode='42501';end if;
 perform 1 from public.agent_tokens t where t.id=p_token and t.user_id=p_actor and t.access_kind='owner' and t.mode='read_only' and t.revoked_at is null and t.expires_at is null;
 if not found then raise exception 'Unavailable'using errcode='42501';end if;
 if not exists(select 1 from public.profiles p where p.id=p_actor and p.role in('admin','owner'))then raise exception 'Unavailable'using errcode='42501';end if;
 perform set_config('myfoodai.agent_token_id',p_token::text,true);
 perform set_config('myfoodai.agent_tool',p_tool,true);
 perform set_config('statement_timeout','3000',true);
end$$;
revoke all on function public.owner_mcp_set_context(uuid,uuid,text)from public,anon,authenticated,service_role;

-- Fixed table and column allowlist for read_table. Secret-named columns
-- (hashes, secrets, keys) are absent; a table absent from this map is refused.
create function public.owner_mcp_table_columns(p_table text)returns text[]
language sql immutable set search_path=public,pg_temp as $$
 select case p_table
  when 'profiles' then array['id','handle','role','created_at','hints_seen','identify_provider','avatar_media_id','default_visibility','display_name','avatar_large_px','avatar_size_media_id']
  when 'posts' then array['id','user_id','caption','eaten_at','visibility','status','created_at','fail_reason','analysis_initialized_at','active_job_id','search_tsv','needs_input','servings','render_time_zone','agent_token_id','identify_model','identify_host','pending_items','deleted_at','summary_comment_id','open_identify_failed','removal_analysis_base','share_code','author_locale','source_post_id','save_as_meal','question','show_on_map']
  when 'post_media' then array['id','post_id','storage_path','position','width','height','kind','phash','not_eaten','mirror_revision']
  when 'post_items' then array['id','post_id','name','portion_text','portion_grams','box','mask_path','confidence','source','created_at','superseded_at','supersedes','not_eaten_grams','count_text','not_eaten_count_text','gtin','not_eaten_calories']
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
  when 'composer_drink_readings' then array['id','user_id','upload_id','position','state','drinks','all_drinks','created_at']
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

-- Every listed table has an indexed order key (primary key or unique index).
create function public.owner_mcp_table_order(p_table text)returns text[]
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
  when 'composer_drink_readings' then array['id']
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

create function public.owner_mcp_audit(p_actor uuid,p_token uuid,p_tool text,p_surface text,p_target uuid default null,p_object uuid default null)returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 perform public.admin_record_open(p_actor,p_target,p_surface,p_object,null);
end$$;
revoke all on function public.owner_mcp_audit(uuid,uuid,text,text,uuid,uuid)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_audit(uuid,uuid,text,text,uuid,uuid)to service_role;

create function public.owner_mcp_list_people(p_actor uuid,p_token uuid,p_tool text,p_filter text,p_search text,p_page integer,p_zone text,p_now timestamptz)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 return public.admin_console_people(p_actor,p_filter,p_search,p_page,p_zone,p_now,null);
end$$;
revoke all on function public.owner_mcp_list_people(uuid,uuid,text,text,text,integer,text,timestamptz)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_list_people(uuid,uuid,text,text,text,integer,text,timestamptz)to service_role;

create function public.owner_mcp_get_person(p_actor uuid,p_token uuid,p_tool text,p_target uuid,p_limit integer default 12)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb; account jsonb; tokens jsonb; metadata jsonb;
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_target is null or p_limit is null or p_limit<1 or p_limit>50 then raise exception 'Unavailable'using errcode='22023';end if;
 result:=public.admin_read_content(p_actor,'person',p_target,null,null,null,p_limit);
 select jsonb_build_object('email',u.email,'created_at',u.created_at,'last_sign_in_at',u.last_sign_in_at)into account from auth.users u where u.id=p_target;
 select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'mode',t.mode,'access_kind',t.access_kind,'created_at',t.created_at,'expires_at',t.expires_at,'revoked_at',t.revoked_at,'last_used_at',t.last_used_at,'token_last4',t.token_last4)order by t.created_at desc,t.id),'[]'::jsonb)into tokens from public.agent_tokens t where t.user_id=p_target;
 select jsonb_build_object(
  'meals',(select count(*)::bigint from public.posts p where p.user_id=p_target and p.deleted_at is null),
  'comments',(select count(*)::bigint from public.post_comments c join public.posts p on p.id=c.post_id where p.user_id=p_target and p.deleted_at is null and c.author='user'),
  'followers',(select count(*)::bigint from public.follows f where f.followee_id=p_target and f.status='accepted'),
  'following',(select count(*)::bigint from public.follows f where f.follower_id=p_target and f.status='accepted'),
  'live_tokens',(select count(*)::bigint from public.agent_tokens t where t.user_id=p_target and t.revoked_at is null),
  'last_activity',(select greatest((select last_sign_in_at from auth.users where id=p_target),(select max(created_at)from public.posts where user_id=p_target and deleted_at is null),(select max(created_at)from public.agent_activity where user_id=p_target))),
  'agent_last_used',(select max(created_at)from public.agent_activity where user_id=p_target)
 )into metadata;
 return coalesce(result,'{}'::jsonb)||jsonb_build_object('account',coalesce(account,'null'::jsonb),'metadata',metadata,'agent_connections',tokens);
end$$;
revoke all on function public.owner_mcp_get_person(uuid,uuid,text,uuid,integer)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_get_person(uuid,uuid,text,uuid,integer)to service_role;

create function public.owner_mcp_list_meals(p_actor uuid,p_token uuid,p_tool text,p_user uuid default null,p_from timestamptz default null,p_until timestamptz default null,p_visibility text default null,p_status text default null,p_page integer default 1,p_limit integer default 50)returns jsonb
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
revoke all on function public.owner_mcp_list_meals(uuid,uuid,text,uuid,timestamptz,timestamptz,text,text,integer,integer)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_list_meals(uuid,uuid,text,uuid,timestamptz,timestamptz,text,text,integer,integer)to service_role;

create function public.owner_mcp_get_meal(p_actor uuid,p_token uuid,p_tool text,p_post uuid)returns jsonb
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
revoke all on function public.owner_mcp_get_meal(uuid,uuid,text,uuid)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_get_meal(uuid,uuid,text,uuid)to service_role;

create function public.owner_mcp_read_photo(p_actor uuid,p_token uuid,p_tool text,p_post uuid,p_media uuid)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb; actor_role text;
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_post is null or p_media is null then raise exception 'Unavailable'using errcode='22023';end if;
 result:=public.admin_read_photo(p_actor,p_post,p_media);
 select role into actor_role from public.profiles where id=p_actor;
 return result||jsonb_build_object('role',actor_role);
end$$;
revoke all on function public.owner_mcp_read_photo(uuid,uuid,text,uuid,uuid)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_read_photo(uuid,uuid,text,uuid,uuid)to service_role;

create function public.owner_mcp_get_feed(p_actor uuid,p_token uuid,p_tool text,p_target uuid,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 20)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_limit is null or p_limit<1 or p_limit>50 then raise exception 'Unavailable'using errcode='22023';end if;
 return public.admin_read_content(p_actor,'feed',p_target,null,p_before,p_before_id,p_limit);
end$$;
revoke all on function public.owner_mcp_get_feed(uuid,uuid,text,uuid,timestamptz,uuid,integer)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_get_feed(uuid,uuid,text,uuid,timestamptz,uuid,integer)to service_role;

create function public.owner_mcp_list_errors(p_actor uuid,p_token uuid,p_tool text,p_page integer,p_now timestamptz)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 return public.admin_console_error_page(p_actor,p_page,p_now,null);
end$$;
revoke all on function public.owner_mcp_list_errors(uuid,uuid,text,integer,timestamptz)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_list_errors(uuid,uuid,text,integer,timestamptz)to service_role;

create function public.owner_mcp_list_jobs(p_actor uuid,p_token uuid,p_tool text,p_status text default null,p_kind text default null,p_post_id uuid default null,p_page integer default 1,p_limit integer default 50)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare target uuid; total bigint; result jsonb;
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_limit is null or p_limit<1 or p_limit>100 or p_page is null or p_page<1 or p_page>100000 then raise exception 'Unavailable'using errcode='22023';end if;
 if p_status is not null and p_status not in('queued','running','finished','error')then raise exception 'Unavailable'using errcode='22023';end if;
 if p_kind is not null and(char_length(p_kind)>60)then raise exception 'Unavailable'using errcode='22023';end if;
 if p_post_id is not null then select user_id into target from public.posts where id=p_post_id;end if;
 perform public.admin_record_open(p_actor,target,'jobs',p_post_id,null);
 select count(*)::bigint into total from public.jobs j where(p_status is null or j.status=p_status)and(p_kind is null or j.kind=p_kind)and(p_post_id is null or j.post_id=p_post_id);
 select jsonb_build_object('total',total,'page',p_page,'limit',p_limit,
  'jobs',coalesce((select jsonb_agg(jsonb_build_object('id',page.id,'post_id',page.post_id,'kind',page.kind,'priority',page.priority,'status',page.status,'attempts',page.attempts,'created_at',page.created_at,'started_at',page.started_at,'finished_at',page.finished_at,'run_after',page.run_after,'error_code',public.admin_error_code(page.error),'payload',page.payload)order by page.created_at desc,page.id desc)from(
   select j.*from public.jobs j where(p_status is null or j.status=p_status)and(p_kind is null or j.kind=p_kind)and(p_post_id is null or j.post_id=p_post_id)
   order by j.created_at desc,j.id desc limit p_limit offset((p_page-1)::bigint*p_limit)
  )page),'[]'::jsonb))into result;
 return result;
end$$;
revoke all on function public.owner_mcp_list_jobs(uuid,uuid,text,text,text,uuid,integer,integer)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_list_jobs(uuid,uuid,text,text,text,uuid,integer,integer)to service_role;

create function public.owner_mcp_list_reports(p_actor uuid,p_token uuid,p_tool text,p_post_id uuid default null,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 25)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_limit is null or p_limit<1 or p_limit>100 then raise exception 'Unavailable'using errcode='22023';end if;
 return public.admin_read_reports(p_actor,p_post_id,p_before,p_before_id,least(p_limit,50));
end$$;
revoke all on function public.owner_mcp_list_reports(uuid,uuid,text,uuid,timestamptz,uuid,integer)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_list_reports(uuid,uuid,text,uuid,timestamptz,uuid,integer)to service_role;

create function public.owner_mcp_read_audit(p_actor uuid,p_token uuid,p_tool text,p_before timestamptz default null,p_before_id bigint default null,p_limit integer default 50)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_limit is null or p_limit<1 or p_limit>100 or((p_before is null)<>(p_before_id is null))then raise exception 'Unavailable'using errcode='22023';end if;
 select jsonb_build_object('entries',coalesce((select jsonb_agg(to_jsonb(page)order by page.viewed_at desc,page.id desc)from(
  select a.id,a.actor_id,a.actor_kind,a.target_id,a.surface,a.action,a.object_id,a.role_before,a.role_after,a.viewed_at,a.agent_token_id,a.tool,coalesce(t.name,'')token_name
  from public.admin_read_audit(p_actor,p_before,p_before_id,p_limit)r join public.admin_content_audit a on a.id=r.id left join public.agent_tokens t on t.id=a.agent_token_id
  order by a.viewed_at desc,a.id desc limit p_limit+1
 )page),'[]'::jsonb))into result;
 return result;
end$$;
revoke all on function public.owner_mcp_read_audit(uuid,uuid,text,timestamptz,bigint,integer)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_read_audit(uuid,uuid,text,timestamptz,bigint,integer)to service_role;

create function public.owner_mcp_overview(p_actor uuid,p_token uuid,p_tool text,p_from timestamptz,p_until timestamptz,p_zone text default 'UTC')returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
 if p_from is null or p_until is null or p_until<=p_from or p_until-p_from>interval '92 days' or p_zone is null or not exists(select 1 from pg_timezone_names where name=p_zone)then raise exception 'Unavailable'using errcode='22023';end if;
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 perform public.admin_record_open(p_actor,null,'overview',null,null);
 with bounds as(select p_from f,p_until u,p_zone z),
 days as(select generate_series((p_from at time zone p_zone)::date,((p_until-interval '1 microsecond')at time zone p_zone)::date,interval '1 day')::date as day),
 meals as materialized(
  select p.id,p.user_id,p.visibility,(p.created_at at time zone p_zone)::date as day,
   case
    when p.agent_token_id is not null then 'agent'
    when exists(select 1 from public.intake_logs i where i.post_id=p.id and i.source='sheet')then 'drink'
    when exists(select 1 from public.post_items pi where pi.post_id=p.id and pi.superseded_at is null and pi.gtin is not null)then 'barcode'
    when exists(select 1 from public.post_media m where m.post_id=p.id and m.kind='photo')then 'photo'
    else 'text'
   end kind
  from public.posts p,bounds b where p.deleted_at is null and p.created_at>=b.f and p.created_at<b.u
 ),
 people_daily as(select day,count(distinct user_id)::bigint n from meals group by day),
 people_week as(select date_trunc('week',day::timestamp)::date as week,count(distinct user_id)::bigint n from meals group by 1),
 people_month as(select date_trunc('month',day::timestamp)::date as month,count(distinct user_id)::bigint n from meals group by 1),
 signups as(select (u.created_at at time zone b.z)::date as day,count(*)::bigint n from auth.users u,bounds b where u.created_at>=b.f and u.created_at<b.u group by 1),
 meal_days as(select day,count(*)::bigint total,
  jsonb_build_object('agent',count(*)filter(where kind='agent'),'drink',count(*)filter(where kind='drink'),'barcode',count(*)filter(where kind='barcode'),'photo',count(*)filter(where kind='photo'),'text',count(*)filter(where kind='text'))by_kind,
  jsonb_build_object('only_me',count(*)filter(where visibility='only_me'),'followers',count(*)filter(where visibility='followers'),'everyone',count(*)filter(where visibility='everyone'))by_audience
  from meals group by day),
 follows_days as(select (f.created_at at time zone b.z)::date as day,count(*)::bigint n from public.follows f,bounds b where f.created_at>=b.f and f.created_at<b.u group by 1),
 likes_days as(select (l.created_at at time zone b.z)::date as day,count(*)::bigint n from public.post_likes l,bounds b where l.created_at>=b.f and l.created_at<b.u group by 1),
 replies_days as(select (r.created_at at time zone b.z)::date as day,count(*)::bigint n from public.post_replies r,bounds b where r.created_at>=b.f and r.created_at<b.u group by 1),
 link_days as(select s.day as day,sum(s.link_opens)::bigint n from public.meal_daily_statistics s,bounds b where s.day between (b.f at time zone b.z)::date and ((b.u-interval '1 microsecond')at time zone b.z)::date group by s.day),
 errors_days as(select (e.at at time zone b.z)::date as day,count(*)::bigint n from public.admin_console_errors(p_from,p_until)e,bounds b group by 1),
 jobs_days as(select (j.created_at at time zone b.z)::date as day,count(*)::bigint n from public.jobs j,bounds b where j.created_at>=b.f and j.created_at<b.u group by 1)
 select jsonb_build_object(
  'range',jsonb_build_object('from',p_from,'until',p_until,'zone',p_zone),
  'accounts_total',(select count(*)::bigint from auth.users),
  'accounts_new_per_day',(select coalesce(jsonb_agg(jsonb_build_object('day',d.day,'count',coalesce(s.n,0))order by d.day),'[]'::jsonb)from days d left join signups s using(day)),
  'people_logged',jsonb_build_object(
   'per_day',(select coalesce(jsonb_agg(jsonb_build_object('day',d.day,'count',coalesce(p.n,0))order by d.day),'[]'::jsonb)from days d left join people_daily p using(day)),
   'per_week',(select coalesce(jsonb_agg(jsonb_build_object('week',w.week,'count',w.n)order by w.week),'[]'::jsonb)from people_week w),
   'per_month',(select coalesce(jsonb_agg(jsonb_build_object('month',m.month,'count',m.n)order by m.month),'[]'::jsonb)from people_month m)),
  'meals_per_day',(select coalesce(jsonb_agg(jsonb_build_object('day',d.day,'total',coalesce(m.total,0),'by_kind',coalesce(m.by_kind,jsonb_build_object('agent',0,'drink',0,'barcode',0,'photo',0,'text',0)),'by_audience',coalesce(m.by_audience,jsonb_build_object('only_me',0,'followers',0,'everyone',0)))order by d.day),'[]'::jsonb)from days d left join meal_days m using(day)),
  'engagement_per_day',(select coalesce(jsonb_agg(jsonb_build_object('day',d.day,'follows',coalesce(f.n,0),'likes',coalesce(l.n,0),'comments',coalesce(r.n,0),'link_opens',coalesce(k.n,0))order by d.day),'[]'::jsonb)from days d left join follows_days f using(day)left join likes_days l using(day)left join replies_days r using(day)left join link_days k using(day)),
  'errors_jobs_per_day',(select coalesce(jsonb_agg(jsonb_build_object('day',d.day,'errors',coalesce(e.n,0),'jobs',coalesce(j.n,0))order by d.day),'[]'::jsonb)from days d left join errors_days e using(day)left join jobs_days j using(day))
 )into result;
 return result;
end$$;
revoke all on function public.owner_mcp_overview(uuid,uuid,text,timestamptz,timestamptz,text)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_overview(uuid,uuid,text,timestamptz,timestamptz,text)to service_role;

create function public.owner_mcp_read_table(p_actor uuid,p_token uuid,p_tool text,p_table text,p_columns text[] default null,p_filters jsonb default '{}'::jsonb,p_page integer default 1,p_limit integer default 50)returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare allowed text[]; ord text[]; cols text[]; fkey text; val jsonb; where_sql text:=''; select_cols text; order_cols text; order_inner text; inner_sql text; rows jsonb; has_more boolean:=false; stripped text[];
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 allowed:=public.owner_mcp_table_columns(p_table);
 if allowed is null then raise exception 'Unavailable'using errcode='42501';end if;
 ord:=public.owner_mcp_table_order(p_table);
 if p_limit is null or p_limit<1 or p_limit>100 or p_page is null or p_page<1 or p_page>100000 then raise exception 'Unavailable'using errcode='22023';end if;
 if p_filters is null or jsonb_typeof(p_filters)<>'object' then raise exception 'Unavailable'using errcode='22023';end if;
 if p_columns is null then cols:=allowed;
 else
  if cardinality(p_columns)<1 or cardinality(p_columns)>100 then raise exception 'Unavailable'using errcode='22023';end if;
  foreach fkey in array p_columns loop
   if fkey is null or not(fkey=any(allowed))then raise exception 'Unavailable'using errcode='42501';end if;
  end loop;
  select array_agg(distinct c)into cols from unnest(p_columns)c;
 end if;
 for fkey in select jsonb_object_keys(p_filters)loop
  if not(fkey=any(allowed))then raise exception 'Unavailable'using errcode='42501';end if;
  val:=p_filters->fkey;
  if val is null then raise exception 'Unavailable'using errcode='22023';end if;
  if val='null'::jsonb then
   where_sql:=where_sql||format(' %s %I is null',case when where_sql=''then 'where'else 'and'end,fkey);
  elsif jsonb_typeof(val)in('string','number','boolean')then
   where_sql:=where_sql||format(' %s %I = %L',case when where_sql=''then 'where'else 'and'end,fkey,val#>>'{}');
  else raise exception 'Unavailable'using errcode='22023';end if;
 end loop;
 perform public.admin_record_open(p_actor,null,'table',null,null);
 select string_agg(format('%I',c),', ')into select_cols from unnest(cols)c;
 select string_agg(format('%I',c),', ')into order_cols from unnest(ord)c;
 select string_agg(format('%I as %I',c,'__o'||(idx-1)),', ')into order_inner from unnest(ord)with ordinality as o(c,idx);
 -- order columns are selected only to keep the page deterministic, then removed.
 inner_sql:=format('select %s, %s from public.%I %s order by %s limit %s offset %s',
  select_cols,order_inner,p_table,where_sql,order_cols,
  p_limit+1,(p_page-1)::bigint*p_limit);
 select array_agg('__o'||(idx-1))into stripped from generate_series(1,cardinality(ord))gs(idx);
 execute format('select coalesce(jsonb_agg(to_jsonb(page)-%L::text[] order by %s),''[]''::jsonb),count(*)>%s from (%s)page',
  stripped,
  (select string_agg(format('page.%I','__o'||(idx-1)),', ')from unnest(ord)with ordinality as o(c,idx)),
  p_limit,inner_sql) into rows,has_more;
 if has_more then rows:=rows-(jsonb_array_length(rows)-1);end if;
 return jsonb_build_object('table',p_table,'columns',cols,'page',p_page,'limit',p_limit,'has_more',has_more,'rows',rows);
end$$;
revoke all on function public.owner_mcp_read_table(uuid,uuid,text,text,text[],jsonb,integer,integer)from public,anon,authenticated,service_role;
grant execute on function public.owner_mcp_read_table(uuid,uuid,text,text,text[],jsonb,integer,integer)to service_role;

notify pgrst,'reload schema';
commit;
