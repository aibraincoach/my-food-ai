-- Author language is a server-owned creation fact, not the reader's language.
-- No backfill: historical posts deliberately retain NULL.
alter table public.posts add column author_locale text check (author_locale in ('en','ja'));
alter table public.post_upload_drafts add column author_locale text check (author_locale in ('en','ja'));

create function public.set_created_author_locale() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare locale text; draft_locale text;
begin
 if tg_op='UPDATE' then
  if new.author_locale is distinct from old.author_locale then
   raise exception 'Author locale is immutable' using errcode='22023';
  end if;
  return new;
 end if;
 -- The only locale input is the service-only publication wrapper below.
 -- Legacy RPCs still create NULL; caller-supplied row fields are never trusted.
 if new.author_locale is not null then
  raise exception 'Author locale is server managed' using errcode='42501';
 end if;
 locale:=nullif(current_setting('mfa.author_locale',true),'');
 if locale is not null and locale not in ('en','ja') then
  raise exception 'Invalid author locale' using errcode='22023';
 end if;
 if locale is not null and coalesce(current_setting('role',true),'') not in ('service_role','none') then
  raise exception 'Author locale requires service authorization' using errcode='42501';
 end if;
 if tg_table_name='posts' then
  select d.author_locale into draft_locale from public.post_upload_drafts d where d.id=new.id and d.user_id=new.user_id;
  locale:=coalesce(draft_locale,locale);
 end if;
 new.author_locale:=locale;
 return new;
end $$;
revoke all on function public.set_created_author_locale() from public,anon,authenticated,service_role;
create trigger posts_author_locale before insert or update of author_locale on public.posts
 for each row execute function public.set_created_author_locale();
create trigger upload_drafts_author_locale before insert or update of author_locale on public.post_upload_drafts
 for each row execute function public.set_created_author_locale();

-- Fixed dispatch preserves existing RPC signatures/defaults, receipts, locks,
-- owner checks and atomic transactions. There is no user-facing locale RPC.
create function public.publish_authored_post(p_kind text,p_args jsonb,p_author_locale text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb; post_id uuid;
 old_locale text:=current_setting('mfa.author_locale',true);
 old_claims text:=current_setting('request.jwt.claims',true);
 old_sub text:=current_setting('request.jwt.claim.sub',true);
begin
 if p_author_locale is null or p_author_locale not in ('en','ja') or jsonb_typeof(p_args) is distinct from 'object' then
  raise exception 'Invalid creation context' using errcode='22023';
 end if;
 if (p_args->>'p_user_id')::uuid is null then raise exception 'Creation owner required' using errcode='22023';end if;
 perform set_config('mfa.author_locale',p_author_locale,true);
 case p_kind
 when 'upload_reserve' then
  result:=public.reserve_post_upload_with_audience((p_args->>'p_operation_id')::uuid,(p_args->>'p_user_id')::uuid,p_args->>'p_caption',(p_args->>'p_eaten_at')::timestamptz,p_args->'p_shots',nullif(p_args->'p_location','null'::jsonb),array(select jsonb_array_elements_text(p_args->'p_not_eaten_positions')::integer),(p_args->>'p_save_as_meal')::boolean,p_args->>'p_render_zone',p_args->>'p_audience');
 when 'upload_publish' then
  post_id:=public.publish_uploaded_post((p_args->>'p_operation_id')::uuid,(p_args->>'p_user_id')::uuid);
 when 'food' then
  post_id:=public.publish_food_operation((p_args->>'p_operation_id')::uuid,(p_args->>'p_user_id')::uuid,p_args->>'p_request_key',(p_args->>'p_eaten_at')::timestamptz,p_args->>'p_name',(p_args->>'p_grams')::numeric,nullif(p_args->'p_nutrition','null'::jsonb),p_args->>'p_render_zone',nullif(p_args->'p_photo','null'::jsonb),nullif(p_args->'p_barcode_correction','null'::jsonb));
 when 'drink' then
  post_id:=public.publish_drink_operation((p_args->>'p_operation_id')::uuid,(p_args->>'p_user_id')::uuid,p_args->>'p_request_key',(p_args->>'p_eaten_at')::timestamptz,p_args->>'p_kind',(p_args->>'p_ml')::integer,p_args->>'p_label',(p_args->>'p_caffeine_mg')::integer,nullif(p_args->'p_nutrition','null'::jsonb),p_args->>'p_render_zone');
 when 'agent' then
  post_id:=public.agent_log_meal((p_args->>'p_user_id')::uuid,(p_args->>'p_token_id')::uuid,p_args->>'p_caption',(p_args->>'p_eaten_at')::timestamptz,p_args->>'p_render_zone');
 when 'copy' then
  -- The application verified this subject using auth.getUser(). Keep the
  -- service role and restore claims after the existing auth.uid owner checks.
  perform set_config('request.jwt.claim.sub',p_args->>'p_user_id',true);
  perform set_config('request.jwt.claims',jsonb_set(coalesce(nullif(old_claims,'')::jsonb,'{}'::jsonb),'{sub}',to_jsonb(p_args->>'p_user_id'))::text,true);
  post_id:=public.publish_copy_operation((p_args->>'p_operation_id')::uuid,(p_args->>'p_source_id')::uuid,(p_args->>'p_saved')::boolean,(p_args->>'p_eaten_at')::timestamptz,p_args->>'p_render_zone');
 else raise exception 'Unknown creation operation' using errcode='22023';
 end case;
 perform set_config('mfa.author_locale',coalesce(old_locale,''),true);
 perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
 perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 return coalesce(result,to_jsonb(post_id));
exception when others then
 perform set_config('mfa.author_locale',coalesce(old_locale,''),true);
 perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
 perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 raise;
end $$;
revoke all on function public.publish_authored_post(text,jsonb,text) from public,anon,authenticated;
grant execute on function public.publish_authored_post(text,jsonb,text) to service_role;
