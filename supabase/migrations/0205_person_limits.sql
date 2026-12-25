-- #1962, #1860, #1855, #148, #149: a limit per person on what had none.
-- No existing limit changes.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';

alter table public.user_call_hits drop constraint user_call_hits_route_check;
alter table public.user_call_hits add constraint user_call_hits_route_check
 check(route in('label','transcribe','fdc_search','fdc_barcode','post','correct','drink_identify','model','cancel','social_write',
  'search','sign_upload','agent_connection','upload_failure'));
create or replace function public.user_hit(p_user_id uuid,p_route text)returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_limit integer;v_hits integer;
begin
 if public.is_anonymous_user(p_user_id)then
  v_limit:=case p_route when 'post'then 1 when 'model'then 8 when 'label'then 1
   when 'transcribe'then 1 when 'fdc_search'then 10 when 'fdc_barcode'then 2
   when 'correct'then 0 when 'drink_identify'then 0 when 'cancel'then 8 when 'social_write'then 0
   when 'search'then 0 when 'sign_upload'then 0 when 'agent_connection'then 0 when 'upload_failure'then 0 end;
  if v_limit is null then raise exception 'Unknown call route' using errcode='22023';end if;
  perform pg_advisory_xact_lock(hashtextextended('anonymous-call:'||p_user_id::text||':'||p_route,0));
  select coalesce(sum(hits),0)into v_hits from public.user_call_hits where user_id=p_user_id and route=p_route;
  if v_hits>=v_limit then return false;end if;
  insert into public.user_call_hits(user_id,route,hour,hits)values(p_user_id,p_route,'epoch',1)
   on conflict(user_id,route,hour)do update set hits=public.user_call_hits.hits+1;
  return true;
 end if;
 if p_route in('model','cancel')then return true;end if;
 v_limit:=case p_route when 'label'then 30 when 'transcribe'then 60
  when 'fdc_search'then 300 when 'fdc_barcode'then 120
  when 'post'then 40 when 'correct'then 100 when 'drink_identify'then 120 when 'social_write'then 100
  when 'search'then 120 when 'sign_upload'then 60 when 'agent_connection'then 10 when 'upload_failure'then 30 end;
 if v_limit is null then raise exception 'Unknown call route' using errcode='22023';end if;
 insert into public.user_call_hits(user_id,route,hour,hits)
 values(p_user_id,p_route,date_trunc('hour',clock_timestamp()),1)
 on conflict(user_id,route,hour)do update set hits=public.user_call_hits.hits+1
 returning hits into v_hits;
 delete from public.user_call_hits where user_id=p_user_id and hour<clock_timestamp()-interval '1 day';
 return v_hits<=v_limit;
end$$;
revoke all on function public.user_hit(uuid,text)from public,anon,authenticated;
grant execute on function public.user_hit(uuid,text)to service_role;

-- At most ten live connections per person, all kinds together. The lock makes
-- two requests at once wait for each other. Ended and expired ones don't count.
create function public.agent_tokens_live_limit()returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('agent-connections:'||new.user_id::text,0));
 if(select count(*)from public.agent_tokens where user_id=new.user_id and revoked_at is null
   and(expires_at is null or expires_at>clock_timestamp()))>=10 then
  raise exception 'Too many live connections' using errcode='P4290';
 end if;
 return new;
end$$;
revoke all on function public.agent_tokens_live_limit()from public,anon,authenticated,service_role;
create trigger agent_tokens_live_limit before insert on public.agent_tokens
 for each row execute function public.agent_tokens_live_limit();

create function public.upload_failures_limit()returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 -- Refuse another account's id before counting against it.
 if auth.uid()is not null and auth.uid()is distinct from new.user_id then
  raise exception 'Not report owner' using errcode='42501';
 end if;
 if not public.user_hit(new.user_id,'upload_failure')then
  raise exception 'Report rate limited' using errcode='P4290';
 end if;
 return new;
end$$;
revoke all on function public.upload_failures_limit()from public,anon,authenticated,service_role;
create trigger upload_failures_limit before insert on public.upload_failures
 for each row execute function public.upload_failures_limit();

-- At most ten notification devices per person (#148, #149), however the row
-- arrives. AFTER, so registering a known device again removes nothing.
create index push_subscriptions_user on public.push_subscriptions(user_id);
create function public.push_subscriptions_keep_ten()returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('push-devices:'||new.user_id::text,0));
 delete from public.push_subscriptions where id in(
  select id from public.push_subscriptions where user_id=new.user_id and id<>new.id
  order by created_at desc,id desc offset 9);
 return null;
end$$;
revoke all on function public.push_subscriptions_keep_ten()from public,anon,authenticated,service_role;
create trigger push_subscriptions_keep_ten after insert or update of user_id on public.push_subscriptions
 for each row execute function public.push_subscriptions_keep_ten();

-- 20 MiB, the size the app already refuses to read above.
update storage.buckets set file_size_limit=20971520 where id='media';

notify pgrst,'reload schema';
commit;
