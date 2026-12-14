begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

-- #1771 (PM, Dec 14): a leftovers photo needs a food photo of the meal's own. A meal without one
-- (text, voice, barcode or saved) gave its leftovers photo position 0, which post_media_not_eaten_photo
-- (0027) refuses, so the attach failed with a generic error on every try. The client offers Leftovers
-- only under the same rule (src/lib/posts/food-photo.ts).
-- The rule sits on the two rows an attachment writes, not inside prepare_/complete_post_photo_attachment,
-- so it holds whichever definition of those functions is installed.
-- Volatile, not stable: a row trigger must see a food photo inserted earlier by the same statement.
-- p_except leaves out the post_media row being changed, so marking a food photo as leftovers can't count itself.
create function public.meal_has_food_photo(p_post_id uuid,p_except uuid default null) returns boolean
language sql volatile security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.post_media where post_id=p_post_id and kind='photo' and not not_eaten and id is distinct from p_except)
$$;
revoke all on function public.meal_has_food_photo(uuid,uuid) from public,anon,authenticated;

create function public.require_food_photo_for_leftovers() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  -- An UPDATE that leaves not_eaten as it was (already leftovers) changes nothing here.
  if tg_op='UPDATE' and old.not_eaten is not distinct from new.not_eaten then return new; end if;
  if new.not_eaten and not public.meal_has_food_photo(new.post_id,case when tg_table_name='post_media' then new.id end) then
    raise exception 'Leftovers need a meal photo' using errcode='22023';
  end if;
  return new;
end $$;
revoke all on function public.require_food_photo_for_leftovers() from public,anon,authenticated;

-- The reservation: prepare_post_photo_attachment refuses before any reservation or lease is written.
create trigger leftovers_need_food_photo before insert on public.post_photo_attachments
  for each row execute function public.require_food_photo_for_leftovers();
-- The completion: a food photo removed after the reservation still refuses the leftovers row. Marking an existing
-- photo as leftovers (0028's multi-photo publish) passes, because that meal keeps its food photo at position 0.
create trigger leftovers_need_food_photo before insert or update of not_eaten on public.post_media
  for each row when (new.not_eaten) execute function public.require_food_photo_for_leftovers();

commit;
