-- #1187: existing keys retain read-write; owners can still only revoke.
begin;
set local lock_timeout='1s';set local statement_timeout='5s';
alter table public.agent_tokens add column mode text not null default 'read_write' check(mode in('read_only','read_write'));
-- only_revoked_at_changes compares the entire row excluding revoked_at, so the
-- new mode is service-written and cannot be escalated by an authenticated owner.
create or replace function public.agent_log_meal(p_user_id uuid,p_token_id uuid,p_caption text,p_eaten_at timestamptz) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_post uuid:=gen_random_uuid();
begin
 perform 1 from public.agent_tokens where id=p_token_id and user_id=p_user_id and revoked_at is null for share;
 if not found then raise exception 'Token required' using errcode='42501';end if;
 if (select mode from public.agent_tokens where id=p_token_id)<>'read_write' then raise exception 'Read-only key' using errcode='PT403';end if;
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
 if (select mode from public.agent_tokens where id=p_token_id)<>'read_write' then raise exception 'Read-only key' using errcode='PT403';end if;
 if p_caption is null or length(btrim(p_caption))=0 or length(p_caption)>2000 or p_eaten_at is null or p_eaten_at>now() then
  raise exception 'Invalid meal' using errcode='22023';end if;
 perform public.reserve_post_upload_with_leftovers(v_post,p_user_id,p_caption,p_eaten_at,'[]'::jsonb,null,'{}'::integer[],false,p_render_zone);
 perform public.publish_uploaded_post(v_post,p_user_id);
 update public.posts set agent_token_id=p_token_id where id=v_post and user_id=p_user_id;
 insert into public.agent_activity(token_id,user_id,action,post_id) values(p_token_id,p_user_id,'posted',v_post);
 return v_post;
end $$;
-- One token fence around the existing correction writer and its activity row.
create function public.agent_correct_meal(p_user_id uuid,p_token_id uuid,p_post_id uuid,p_text text)returns public.post_comments
language plpgsql security definer set search_path=public,pg_temp as $correct$
declare result public.post_comments;
begin
 perform 1 from public.agent_tokens where id=p_token_id and user_id=p_user_id and revoked_at is null for share;
 if not found then raise exception 'Token required' using errcode='PT401';end if;
 if(select mode from public.agent_tokens where id=p_token_id)<>'read_write' then raise exception 'Read-only key' using errcode='PT403';end if;
 select * into result from public.append_post_comment(p_post_id,p_user_id,p_text);
 insert into public.agent_activity(token_id,user_id,action,post_id)values(p_token_id,p_user_id,'corrected',p_post_id);
 return result;
end $correct$;
revoke all on function public.agent_correct_meal(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.agent_correct_meal(uuid,uuid,uuid,text)to service_role;
notify pgrst,'reload schema';
commit;
