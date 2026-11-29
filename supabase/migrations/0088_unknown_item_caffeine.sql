-- File first: applying this migration needs RT's written yes and the PM's order.
-- Apply before deploying a writer that emits unknown item caffeine amounts.
alter table public.intake_logs alter column amount drop not null;
alter table public.intake_logs drop constraint intake_amount_range;
alter table public.intake_logs add constraint intake_amount_range check (
 (kind='water' and amount is not null and amount between 1 and 5000) or
 (kind='caffeine' and (
   (amount is not null and amount between 1 and 1000) or
   (amount is null and source='item' and post_item_id is not null)
 )) or
 (kind='alcohol' and amount is not null and amount between 1 and 500)
);
