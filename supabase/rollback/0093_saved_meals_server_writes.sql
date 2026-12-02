-- Restore the reviewed pre-0093 owner policy. Compare with the apply-time snapshot.
begin;
drop policy saved_meals_owner_select on public.saved_meals;
drop policy saved_meals_owner_delete on public.saved_meals;
create policy saved_meals_owner on public.saved_meals for all using(user_id=auth.uid()) with check(user_id=auth.uid());
commit;
