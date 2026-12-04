-- Apply before deploying a writer of unknown item alcohol; production needs the PM's order.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
do $$ begin
 if not exists(select 1 from pg_attribute where attrelid='public.intake_logs'::regclass and attname='amount' and not attnotnull and not attisdropped)
 or not exists(select 1 from pg_constraint where conrelid='public.intake_logs'::regclass and conname='intake_amount_range' and contype='c' and convalidated) then
  raise exception '0097 requires the validated 0088 nullable intake amount constraint' using errcode='22023';
 end if;
end $$;
alter table public.intake_logs drop constraint intake_amount_range;
alter table public.intake_logs add constraint intake_amount_range check (
 (kind='water' and amount is not null and amount between 1 and 5000) or
 (kind='caffeine' and (
   (amount is not null and amount between 1 and 1000) or
   (amount is null and source='item' and post_item_id is not null)
 )) or
 (kind='alcohol' and (
   (amount is not null and amount between 1 and 500) or
   (amount is null and source='item' and post_item_id is not null)
 ))
);
commit;

