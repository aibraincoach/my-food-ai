-- #1221: additive typed MEXT trace identity. File-first, UNAPPLIED and held.
-- Apply only with RT written database yes and the PM's exact order.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '5s';
alter table public.model_calls add column reference_ref text;
alter table public.model_calls drop constraint model_calls_kind_check;
alter table public.model_calls add constraint model_calls_kind_check check (
  kind in ('sam','spark_identify','spark_correct','spark_same_meal','spark_search','fdc','transcribe','spark_label','spark_remainder','mext')
);
alter table public.model_calls add constraint model_calls_reference_ref_check check (
  (kind = 'mext' and fdc_id is null and (
    (error is null and reference_ref is not null and reference_ref ~ '^mext:[0-9]{5}$')
    or (error is not null and reference_ref is null)
  ))
  or (kind <> 'mext' and reference_ref is null)
);
-- Trace retention is defined after all writers by 0090; no working-data exception remains.

commit;
