-- Undoes 0210. The foods come from published files, so nothing of a person's is lost; import them again after reapplying.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';
drop function if exists public.search_reference_foods(text, text);
drop view if exists public.all_reference_foods;
drop index if exists public.jp_foods_words;
drop table if exists public.reference_foods;
notify pgrst, 'reload schema';
commit;
