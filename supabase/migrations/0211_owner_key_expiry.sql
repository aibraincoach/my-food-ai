-- #1898: an owner connection ends 30 days after it is made, like a person's link.
-- #1958: keys made before this were shown inside an address, so they are revoked.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
alter table public.agent_tokens drop constraint agent_token_expiry_kind;
update public.agent_tokens set revoked_at=coalesce(revoked_at,now()),expires_at=created_at+interval '720 hours' where access_kind='owner';
alter table public.agent_tokens add constraint agent_token_expiry_kind check(
 (access_kind='token' and expires_at is null) or
 (access_kind in('link','owner') and mode='read_only' and expires_at=created_at+interval '720 hours' and expires_at is not null));
create or replace function public.set_agent_link_expiry()returns trigger
language plpgsql set search_path=public,pg_temp as $expiry$
begin
 new.expires_at:=case when new.access_kind in('link','owner') then new.created_at+interval '720 hours' else null end;
 return new;
end $expiry$;
-- The owner tools' own checks: a key works until its end date.
CREATE OR REPLACE FUNCTION public.owner_mcp_set_context(p_actor uuid, p_token uuid, p_tool text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 if p_actor is null or p_token is null or p_tool is null or char_length(p_tool) not between 1 and 64 then raise exception 'Unavailable'using errcode='42501';end if;
 perform 1 from public.agent_tokens t where t.id=p_token and t.user_id=p_actor and t.access_kind='owner' and t.mode='read_only' and t.revoked_at is null and t.expires_at>clock_timestamp();
 if not found then raise exception 'Unavailable'using errcode='42501';end if;
 if not exists(select 1 from public.profiles p where p.id=p_actor and p.role='owner')then raise exception 'Unavailable'using errcode='42501';end if;
 perform set_config('myfoodai.agent_token_id',p_token::text,true);
 perform set_config('myfoodai.agent_tool',p_tool,true);
 perform set_config('statement_timeout','3000',true);
end$function$;
CREATE OR REPLACE FUNCTION public.admin_record_open(p_actor uuid, p_target uuid, p_surface text, p_object uuid, p_request_nonce uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare recorded public.admin_content_audit;
 agent_token uuid:=nullif(current_setting('myfoodai.agent_token_id',true),'')::uuid;
 agent_tool text:=nullif(current_setting('myfoodai.agent_tool',true),'');
 expected_kind text:=case when agent_token is null then 'user' else 'agent' end;
begin
 perform public.require_admin_actor(p_actor);
 if agent_token is not null then
  if agent_tool is null or char_length(agent_tool) not between 1 and 64 then raise exception 'Unavailable' using errcode='42501';end if;
  if not exists(select 1 from public.agent_tokens t where t.id=agent_token and t.user_id=p_actor and t.access_kind='owner' and t.mode='read_only' and t.revoked_at is null and t.expires_at>clock_timestamp())then raise exception 'Unavailable' using errcode='42501';end if;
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
end$function$;
commit;
