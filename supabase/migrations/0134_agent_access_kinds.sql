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

alter table public.agent_tokens add column access_kind text not null default 'token' check(access_kind in('token','link'));
alter table public.agent_tokens add column expires_at timestamptz;
alter table public.agent_tokens add constraint agent_token_expiry_kind check(
 (access_kind='token' and expires_at is null) or
 (access_kind='link' and mode='read_only' and expires_at=created_at+interval '720 hours' and expires_at is not null));
create function public.set_agent_link_expiry()returns trigger
language plpgsql set search_path=public,pg_temp as $expiry$
begin
 new.expires_at:=case when new.access_kind='link' then new.created_at+interval '720 hours' else null end;
 return new;
end $expiry$;
revoke all on function public.set_agent_link_expiry()from public,anon,authenticated;
create trigger set_agent_link_expiry before insert on public.agent_tokens for each row execute function public.set_agent_link_expiry();

create or replace function public.agent_hit(p_token_id uuid,p_limit integer,p_increment integer default 1) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_hits integer;
begin
 if p_limit is null or p_limit<>60 or p_increment is null or p_increment not between 1 and 61 then raise exception 'Invalid call limit' using errcode='22023'; end if;
 perform 1 from public.agent_tokens where id=p_token_id and revoked_at is null and (expires_at is null or expires_at>clock_timestamp()) for update;
 if not found then raise exception 'Token required' using errcode='PT401';end if;
 insert into public.agent_token_hits(token_id,minute,hits) values(p_token_id,date_trunc('minute',clock_timestamp()),p_increment)
 on conflict(token_id,minute) do update set hits=public.agent_token_hits.hits+p_increment returning hits into v_hits;
 delete from public.agent_token_hits where minute<clock_timestamp()-interval '1 hour';
 if v_hits<=p_limit then update public.agent_tokens set last_used_at=clock_timestamp() where id=p_token_id;end if;
 return v_hits<=p_limit;
end $$;

notify pgrst,'reload schema';
commit;
