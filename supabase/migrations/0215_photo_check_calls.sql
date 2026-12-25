-- #2019: the quick photo check, on trial, is recorded as its own kind of model call. Apply before the app that makes it.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';
alter table public.model_calls drop constraint model_calls_kind_check;
alter table public.model_calls add constraint model_calls_kind_check check (
  kind in ('sam','spark_identify','spark_correct','spark_same_meal','spark_search','fdc','transcribe','spark_label','spark_remainder','photo_check','mext')
);
commit;
