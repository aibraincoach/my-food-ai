-- Undo 0222. The app of #1903 must be rolled back first: it calls this function when a photo copy fails.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';
drop function public.persist_analysis_unpublished(uuid,uuid,jsonb,jsonb,jsonb,text,text,boolean,boolean,jsonb);
notify pgrst,'reload schema';
commit;
