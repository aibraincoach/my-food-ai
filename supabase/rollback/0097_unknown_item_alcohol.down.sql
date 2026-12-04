-- Separate PM order required. Never discard or invent an unknown alcohol value.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
do $$ begin
 if exists(select 1 from public.intake_logs where kind='alcohol' and amount is null) then
  raise exception 'Cannot roll back 0097 while unknown alcohol rows exist' using errcode='22023';
 end if;
end $$;
alter table public.intake_logs drop constraint intake_amount_range;
alter table public.intake_logs add constraint intake_amount_range check (
 (kind='water' and amount is not null and amount between 1 and 5000) or
 (kind='caffeine' and (
   (amount is not null and amount between 1 and 1000) or
   (amount is null and source='item' and post_item_id is not null)
 )) or
 (kind='alcohol' and amount is not null and amount between 1 and 500)
);
commit;

