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
create function public.meal_has_food_photo(p_post_id uuid) returns boolean
language sql volatile security definer set search_path=public,pg_temp as $$
  select exists(select 1 from public.post_media where post_id=p_post_id and kind='photo' and not not_eaten)
$$;
revoke all on function public.meal_has_food_photo(uuid) from public,anon,authenticated;

create function public.require_food_photo_for_leftovers() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.not_eaten and not public.meal_has_food_photo(new.post_id) then
    raise exception 'Leftovers need a meal photo' using errcode='22023';
  end if;
  return new;
end $$;
revoke all on function public.require_food_photo_for_leftovers() from public,anon,authenticated;

-- The reservation: prepare_post_photo_attachment refuses before any reservation or lease is written.
create trigger leftovers_need_food_photo before insert on public.post_photo_attachments
  for each row execute function public.require_food_photo_for_leftovers();
-- The completion: a food photo removed after the reservation still refuses the leftovers row.
create trigger leftovers_need_food_photo before insert on public.post_media
  for each row when (new.not_eaten) execute function public.require_food_photo_for_leftovers();

commit;
