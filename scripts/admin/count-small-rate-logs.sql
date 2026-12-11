-- Counts only; root-owned pre-merge read, no identities or content.
begin read only;
set local statement_timeout='5s';set local lock_timeout='1s';
select jsonb_build_object(
 'agent_token_hits',(select count(*)from public.agent_token_hits where minute<statement_timestamp()-interval '1 day'),
 'social_search_hits',(select count(*)from public.social_search_hits where minute<statement_timestamp()-interval '1 day'),
 'meal_link_failures',(select count(*)from public.meal_link_failures where minute<statement_timestamp()-interval '1 day')) as expired_rate_bucket_counts;
commit;
