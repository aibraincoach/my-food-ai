-- Undo 0205: the previous limits, no connection ceiling or device ceiling, no report limit.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';
update storage.buckets set file_size_limit=null where id='media';
drop trigger push_subscriptions_keep_ten on public.push_subscriptions;
drop function public.push_subscriptions_keep_ten();
drop index public.push_subscriptions_user;
drop trigger upload_failures_limit on public.upload_failures;
drop function public.upload_failures_limit();
drop trigger agent_tokens_live_limit on public.agent_tokens;
drop function public.agent_tokens_live_limit();
delete from public.user_call_hits where route in('search','sign_upload','agent_connection','upload_failure');
alter table public.user_call_hits drop constraint user_call_hits_route_check;
alter table public.user_call_hits add constraint user_call_hits_route_check
 check(route in('label','transcribe','fdc_search','fdc_barcode','post','correct','drink_identify','model','cancel','social_write'));
create or replace function public.user_hit(p_user_id uuid,p_route text)returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_limit integer;v_hits integer;
begin
 if public.is_anonymous_user(p_user_id)then
  v_limit:=case p_route when 'post'then 1 when 'model'then 8 when 'label'then 1
   when 'transcribe'then 1 when 'fdc_search'then 10 when 'fdc_barcode'then 2
   when 'correct'then 0 when 'drink_identify'then 0 when 'cancel'then 8 when 'social_write'then 0 end;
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
  when 'post'then 40 when 'correct'then 100 when 'drink_identify'then 120 when 'social_write'then 100 end;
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
notify pgrst,'reload schema';
commit;
