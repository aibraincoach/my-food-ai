-- #1567. Only expired rate buckets; durable receipts, histories and ledgers remain.
-- Provisional number: reconcile with actual main migration order at merge.
begin;
set local lock_timeout='1s';set local statement_timeout='5s';
create index agent_token_hits_retention_minute on public.agent_token_hits(minute,token_id);
create index social_search_hits_retention_minute on public.social_search_hits(minute,user_id);

create function public.retention_small_rate_logs_batch(p_limit integer default 1000)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare cutoff timestamptz:=statement_timestamp()-interval '1 day';a integer;s integer;m integer;
begin
 if p_limit is null or p_limit<1 or p_limit>1000 then raise exception 'Invalid retention batch'using errcode='22023';end if;
 -- Fixed shares bound TOTAL work and prevent one busy table starving the others.
 with expired as(select token_id,minute from public.agent_token_hits where minute<cutoff
  order by minute,token_id limit ((p_limit+2)/3) for update skip locked)
 delete from public.agent_token_hits h using expired e where h.token_id=e.token_id and h.minute=e.minute;
 get diagnostics a=row_count;
 with expired as(select user_id,minute from public.social_search_hits where minute<cutoff
  order by minute,user_id limit ((p_limit+1)/3) for update skip locked)
 delete from public.social_search_hits h using expired e where h.user_id=e.user_id and h.minute=e.minute;
 get diagnostics s=row_count;
 with expired as(select address_sha256,minute from public.meal_link_failures where minute<cutoff
  order by minute,address_sha256 limit (p_limit/3) for update skip locked)
 delete from public.meal_link_failures h using expired e where h.address_sha256=e.address_sha256 and h.minute=e.minute;
 get diagnostics m=row_count;
 return jsonb_build_object('agent_token_hits',a,'social_search_hits',s,'meal_link_failures',m,'total',a+s+m);
end$$;
revoke all on function public.retention_small_rate_logs_batch(integer)from public,anon,authenticated;
grant execute on function public.retention_small_rate_logs_batch(integer)to service_role;
select cron.schedule('my-food-ai-retention-small-rate-logs','40 3 * * *',
 'begin; set local lock_timeout=''1s''; set local statement_timeout=''5s''; select public.retention_small_rate_logs_batch(1000); commit;');
notify pgrst,'reload schema';
commit;
