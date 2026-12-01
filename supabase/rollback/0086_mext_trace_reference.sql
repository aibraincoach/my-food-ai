-- Refuse to erase typed provenance. Reverting the matcher keeps the schema.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '5s';
do $$ begin
  if exists(select 1 from public.model_calls where kind='mext' or reference_ref is not null) then
    raise exception '0086 rollback refused: MEXT traces exist' using errcode='55000';
  end if;
end $$;
-- #1482: 0086 no longer changes trace retention in either direction.

alter table public.model_calls drop constraint model_calls_reference_ref_check;
alter table public.model_calls drop constraint model_calls_kind_check;
alter table public.model_calls add constraint model_calls_kind_check check (kind in ('sam','spark_identify','spark_correct','spark_same_meal','spark_search','fdc','transcribe','spark_label','spark_remainder'));
alter table public.model_calls drop column reference_ref;
commit;
