begin;
set local lock_timeout='1s';set local statement_timeout='5s';
lock table public.agent_tokens in access exclusive mode;
do $guard$begin if exists(select 1 from public.agent_tokens where mode='read_only'and revoked_at is null)then raise exception 'Revoke live read-only keys before rollback'using errcode='55000';end if;end $guard$;
create or replace function public.agent_log_meal(p_user_id uuid,p_token_id uuid,p_caption text,p_eaten_at timestamptz) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_post uuid:=gen_random_uuid();
begin
 perform 1 from public.agent_tokens where id=p_token_id and user_id=p_user_id and revoked_at is null for share;
 if not found then raise exception 'Token required' using errcode='42501';end if;
 if p_caption is null or length(btrim(p_caption))=0 or length(p_caption)>2000 or p_eaten_at is null or p_eaten_at>now() then
  raise exception 'Invalid meal' using errcode='22023';end if;
 perform public.reserve_post_upload_with_leftovers(v_post,p_user_id,p_caption,p_eaten_at,'[]'::jsonb,null,'{}'::integer[],false,'UTC');
 perform public.publish_uploaded_post(v_post,p_user_id);
 update public.posts set agent_token_id=p_token_id where id=v_post and user_id=p_user_id;
 insert into public.agent_activity(token_id,user_id,action,post_id) values(p_token_id,p_user_id,'posted',v_post);
 return v_post;
end $$;
create or replace function public.agent_log_meal(p_user_id uuid,p_token_id uuid,p_caption text,p_eaten_at timestamptz,p_render_zone text) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_post uuid:=gen_random_uuid();
begin
 perform public.require_capture_zone(p_render_zone);
 perform 1 from public.agent_tokens where id=p_token_id and user_id=p_user_id and revoked_at is null for share;
 if not found then raise exception 'Token required' using errcode='42501';end if;
 if p_caption is null or length(btrim(p_caption))=0 or length(p_caption)>2000 or p_eaten_at is null or p_eaten_at>now() then
  raise exception 'Invalid meal' using errcode='22023';end if;
 perform public.reserve_post_upload_with_leftovers(v_post,p_user_id,p_caption,p_eaten_at,'[]'::jsonb,null,'{}'::integer[],false,p_render_zone);
 perform public.publish_uploaded_post(v_post,p_user_id);
 update public.posts set agent_token_id=p_token_id where id=v_post and user_id=p_user_id;
 insert into public.agent_activity(token_id,user_id,action,post_id) values(p_token_id,p_user_id,'posted',v_post);
 return v_post;
end $$;
drop function public.agent_correct_meal(uuid,uuid,uuid,text);
alter table public.agent_tokens drop column mode;
notify pgrst,'reload schema';
commit;
