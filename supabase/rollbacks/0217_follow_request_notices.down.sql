-- Undo 0217. The app must no longer send follow request notifications.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';
drop function public.withdrawn_follow_request(text);
drop function public.claim_follow_notices(uuid);
drop table public.follow_request_notices;
notify pgrst,'reload schema';
commit;
