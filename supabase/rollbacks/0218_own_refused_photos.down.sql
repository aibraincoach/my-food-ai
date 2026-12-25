-- Undo 0218. The app then shows its owner no message about a refused photo.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';
drop function public.own_refused_photos(uuid[]);
notify pgrst,'reload schema';
commit;
