-- Undo 0215. The app must no longer make the check. Its records go: the old rule doesn't know them.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';
delete from public.model_calls where kind='photo_check';
alter table public.model_calls drop constraint model_calls_kind_check;
alter table public.model_calls add constraint model_calls_kind_check check (
  kind in ('sam','spark_identify','spark_correct','spark_same_meal','spark_search','fdc','transcribe','spark_label','spark_remainder','mext')
);
commit;
