-- Meds & vitamins entries (#1827 Part B, Round 77): a record that is not a meal or a drink.
-- Private to the person, never a post, no audience column and no link to posts.
-- Deliberately not in the #1807 owner-agent read_table list, so these rows stay
-- out of the owner agent API and /mcp (list_meals/get_meal).
create table public.meds_vitamins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  amount numeric not null,
  unit text not null,
  taken_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint meds_vitamins_name_length check (char_length(btrim(name)) between 1 and 60),
  constraint meds_vitamins_amount_positive check (amount > 0 and amount <> 'NaN'::numeric),
  constraint meds_vitamins_unit_valid check (unit in ('mg', 'mcg', 'g', 'IU', 'mL', 'tablet', 'capsule', 'dose'))
);

create index meds_vitamins_user_taken_idx on public.meds_vitamins (user_id, taken_at desc);

-- now() is not immutable, so the future limit is a trigger rather than a CHECK.
create function public.meds_vitamins_taken_at_limit() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.taken_at > now() + interval '1 hour' then
    raise exception 'A Meds & vitamins entry cannot be more than one hour ahead' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function public.meds_vitamins_taken_at_limit() from public, anon, authenticated;
create trigger meds_vitamins_taken_at_limit
before insert or update on public.meds_vitamins
for each row execute function public.meds_vitamins_taken_at_limit();

alter table public.meds_vitamins enable row level security;
revoke all on public.meds_vitamins from public, anon, authenticated;
grant select, insert, update, delete on public.meds_vitamins to authenticated;

create policy meds_vitamins_owner_select on public.meds_vitamins
  for select to authenticated using (auth.uid() = user_id);
create policy meds_vitamins_owner_insert on public.meds_vitamins
  for insert to authenticated with check (auth.uid() = user_id);
create policy meds_vitamins_owner_update on public.meds_vitamins
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy meds_vitamins_owner_delete on public.meds_vitamins
  for delete to authenticated using (auth.uid() = user_id);
