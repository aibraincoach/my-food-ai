-- #1583. Apply AFTER the feed/legal deployment is serving (planner Dec9 20:24Z).
-- Schema read by the feed is in0113 and must be applied/read back BEFORE deploy.
-- This changes only future profiles, never existing profiles or posted meals.
begin;
alter table public.profiles alter column default_visibility set default 'everyone';
commit;
