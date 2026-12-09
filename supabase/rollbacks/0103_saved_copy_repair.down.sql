-- Roll application callers back before dropping these service-only RPCs.
-- The receipt table is new retry state; its removal loses repair acknowledgement.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
drop function public.repair_saved_copy(uuid,uuid,jsonb,jsonb,jsonb);
drop function public.saved_copy_repair_snapshot(uuid,uuid);
drop table public.saved_copy_repair_receipts;
notify pgrst,'reload schema';
commit;
