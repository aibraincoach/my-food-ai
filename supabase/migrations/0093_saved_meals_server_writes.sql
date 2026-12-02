-- #1404: ship the server app first. Production apply needs a separate PM/RT order.
begin;
do $$
begin
 if not exists(select 1 from pg_policies where schemaname='public' and tablename='saved_meals' and policyname='saved_meals_owner' and cmd='ALL')
 or exists(select 1 from pg_policies where schemaname='public' and tablename='saved_meals' and policyname<>'saved_meals_owner') then
  raise exception 'Unexpected saved meal policies; snapshot and review before applying';
 end if;
end $$;
drop policy saved_meals_owner on public.saved_meals;
create policy saved_meals_owner_select on public.saved_meals for select using(user_id=auth.uid());
create policy saved_meals_owner_delete on public.saved_meals for delete using(user_id=auth.uid());
-- Table grants, SELECT semantics and existing functions stay unchanged.
commit;
