// SUPABASE_DB_URL=<isolated migrated database> node --test tests/db/venues.test.mjs
// #1592 Round 108 / Step B: venues table, owner-only meal venue link, move/unlink,
// grey-pin "Find the venue", venue map pins and closed venues, against real SQL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

function sql(input) {
  assert.ok(process.env.SUPABASE_DB_URL, 'SUPABASE_DB_URL is required');
  const run = spawnSync('psql', ['-X', '-qAt', '--dbname', process.env.SUPABASE_DB_URL, '-v', 'ON_ERROR_STOP=1'], { input, encoding: 'utf8', timeout: 20000 });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}

test('venues link, owner-only move/unlink, grey pin, map pins and closed venues', () => {
  const out = sql(`
  begin;
  set local lock_timeout='5s';set local statement_timeout='20s';
  do $test$ declare
    u1 uuid:=gen_random_uuid(); u2 uuid:=gen_random_uuid();
    p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); p4 uuid:=gen_random_uuid(); p5 uuid:=gen_random_uuid(); p6 uuid:=gen_random_uuid(); p7 uuid:=gen_random_uuid();
    lat double precision:=35.6595; lng double precision:=139.7005;
    mlat double precision; mlng double precision; macc real;
    area text; moved int; n int; m jsonb; row public.post_locations; mv record; vname text; vdist real; vcount int;
  begin
   if has_table_privilege('authenticated','public.venues','select') then raise exception 'venues exposed to authenticated'; end if;
   if has_table_privilege('anon','public.venues','select') then raise exception 'venues exposed to anon'; end if;
   if not has_table_privilege('service_role','public.venues','select') then raise exception 'service_role cannot read venues'; end if;

   insert into auth.users(id) values(u1),(u2);
   insert into public.profiles(id,handle) values(u1,'venue-a-'||substr(u1::text,1,6)),(u2,'venue-b-'||substr(u2::text,1,6));
   perform public.upsert_venue('gers-spillstone','Spillstone Coffee','coffee_shop','12 Jalan A',lat,lng,0.95,'meta','2026-12-16.0');
   perform public.upsert_venue('gers-bannock','Bannock Bakery','bakery','14 Jalan B',lat+0.001,lng+0.001,0.95,'meta','2026-12-16.0');

   insert into public.posts(id,user_id,caption,eaten_at,status,visibility,show_on_map) values
    (p1,u1,'meal one','2026-12-20T08:00:00Z','ready','everyone',true),
    (p2,u1,'meal two','2026-12-20T12:00:00Z','ready','everyone',true),
    (p3,u2,'other meal','2026-12-20T12:00:00Z','ready','everyone',true),
    (p4,u1,'no venue meal','2026-12-21T12:00:00Z','ready','everyone',true);
   insert into public.post_locations(post_id,lat,lng,accuracy_m) values
    (p1,lat+0.0004,lng+0.0004,10),(p2,lat+0.0005,lng+0.0004,10),(p3,lat+0.0004,lng+0.0004,10),(p4,lat+0.05,lng+0.05,10);

   perform set_config('request.jwt.claims',jsonb_build_object('sub',u1,'role','authenticated')::text,true);
   select * into mv from public.meal_venue(p1);
   if not mv.has_location or mv.place_id is not null then raise exception 'unlinked meal wrong: % %',mv.has_location,mv.place_id; end if;

   -- Moving to the venue takes the venue's point, stores the measured distance and turns off Show on the map.
   perform public.move_meal_to_venue(p1,'gers-spillstone');
   select * into row from public.post_locations where post_id=p1;
   if row.place_id is distinct from 'gers-spillstone' then raise exception 'move did not link venue'; end if;
   if row.lat<>lat or row.lng<>lng then raise exception 'move did not take venue point'; end if;
   if row.place_distance_m is null or row.place_distance_m<30 or row.place_distance_m>80 then raise exception 'distance not stored: %',row.place_distance_m; end if;
   if (select show_on_map from public.posts where id=p1) then raise exception 'move left show_on_map on'; end if;
   select name,distance_m into vname,vdist from public.meal_venue(p1);
   if vname is distinct from 'Spillstone Coffee' or vdist is null then raise exception 'meal_venue missing venue: % %',vname,vdist; end if;

   -- An anonymous session cannot read or move it either.
   perform set_config('request.jwt.claims',jsonb_build_object('sub',u1,'role','authenticated','is_anonymous',true)::text,true);
   if exists(select 1 from public.meal_venue(p1)) then raise exception 'anonymous session read the venue'; end if;
   begin perform public.move_meal_to_venue(p1,'gers-spillstone'); raise exception 'anonymous session moved the meal'; exception when sqlstate '42501' then null; end;
   -- Another account cannot read or move this meal's venue.
   perform set_config('request.jwt.claims',jsonb_build_object('sub',u2,'role','authenticated')::text,true);
   if exists(select 1 from public.meal_venue(p1)) then raise exception 'other account read the venue'; end if;
   begin perform public.move_meal_to_venue(p1,'gers-spillstone'); raise exception 'other account moved the meal'; exception when sqlstate 'P0002' then null; end;
   -- u2's own meal at the same point is untouched by u1's grey-pin move below.
   perform public.move_meal_to_venue(p3,'gers-spillstone');

   perform set_config('request.jwt.claims',jsonb_build_object('sub',u1,'role','authenticated')::text,true);
   mlat:=lat+0.0004; mlng:=lng+0.0004; macc:=10;
   -- Remove restores the meal's own coordinates, not the venue point.
   perform public.unlink_meal_venue(p1);
   select * into row from public.post_locations where post_id=p1;
   if row.place_id is not null or row.place_distance_m is not null then raise exception 'unlink kept the venue'; end if;
   if row.lat<>mlat or row.lng<>mlng or row.accuracy_m is distinct from macc then raise exception 'unlink did not restore owner coordinates: % % %',row.lat,row.lng,row.accuracy_m; end if;
   if (select show_on_map from public.posts where id=p1) then raise exception 'unlink left show_on_map on'; end if;
   perform public.unlink_meal_venue(p1);
   select * into row from public.post_locations where post_id=p1;
   if row.lat<>mlat or row.lng<>mlng or row.accuracy_m is distinct from macc then raise exception 'idempotent unlink deleted meal coordinates: % % %',row.lat,row.lng,row.accuracy_m; end if;
   perform public.unlink_meal_venue(p1);
   select * into row from public.post_locations where post_id=p1;
   if row.lat<>mlat or row.lng<>mlng then raise exception 'third unlink changed coords: % %',row.lat,row.lng; end if;
   -- Meal GPS with no venue: unlink is a no-op.
   insert into public.posts(id,user_id,caption,eaten_at,status,visibility,show_on_map) values(p7,u1,'gps only','2026-12-24T12:00:00Z','ready','everyone',true);
   insert into public.post_locations(post_id,lat,lng,accuracy_m) values(p7,mlat+0.001,mlng+0.001,8);
   perform public.unlink_meal_venue(p7);
   select * into row from public.post_locations where post_id=p7;
   if row.lat<>(mlat+0.001) or row.lng<>(mlng+0.001) or row.accuracy_m is distinct from 8 then raise exception 'unlink without venue changed row: % %',row.lat,row.lng; end if;
   -- Venue A then venue B: remove still restores the original meal position.
   perform public.move_meal_to_venue(p1,'gers-spillstone');
   perform public.move_meal_to_venue(p1,'gers-bannock');
   perform public.unlink_meal_venue(p1);
   select * into row from public.post_locations where post_id=p1;
   if row.lat<>mlat or row.lng<>mlng or row.accuracy_m is distinct from macc then raise exception 'unlink after venue swap wrong: % %',row.lat,row.lng; end if;

   -- Find the venue on a grey pin: every meal of this owner at that unnamed pin moves in one step.
   area:=public.map_area_id(lat,lng);
   moved:=public.move_area_meals_to_venue(area,'gers-spillstone',p1);
   if moved<>2 then raise exception 'grey pin moved % meals, expected 2',moved; end if;
   if (select count(*) from public.post_locations where post_id in (p1,p2) and place_id='gers-spillstone')<>2 then raise exception 'grey pin left a meal unnamed'; end if;
   if (select show_on_map from public.posts where id=p2) then raise exception 'grey pin left show_on_map on'; end if;
   if (select place_id from public.post_locations where post_id=p3) is distinct from 'gers-spillstone' then raise exception 'other account meal changed'; end if;
   begin perform public.move_area_meals_to_venue(area,'missing-venue',p1); raise exception 'missing venue accepted'; exception when sqlstate 'P0002' then null; end;
   begin perform public.move_area_meals_to_venue(area,'gers-spillstone',p3); raise exception 'other account anchor accepted'; exception when sqlstate 'P0002' then null; end;

   -- Owner map: meals without nutrition stay null kcal, not zero.
   insert into public.posts(id,user_id,caption,eaten_at,status,visibility,show_on_map) values(p5,u1,'no nutrition','2026-12-22T12:00:00Z','ready','everyone',true);
   insert into public.post_locations(post_id,lat,lng,accuracy_m) values(p5,lat+0.0006,lng+0.0004,10);
   m:=public.map_my_places();
   if not exists(
    select 1 from jsonb_array_elements(m->'places') place
    cross join lateral jsonb_array_elements(place->'meals') meal
    where meal->>'id'=p5::text
   ) then raise exception 'no-nutrition meal missing from map: %',m; end if;
   if exists(
    select 1 from jsonb_array_elements(m->'places') place
    cross join lateral jsonb_array_elements(place->'meals') meal
    where meal->>'id'=p5::text and jsonb_typeof(meal->'kcal') is distinct from 'null'
   ) then raise exception 'no-nutrition meal should have json null kcal, not absent or zero: %',m; end if;

   -- Owner map: venue pin carries the venue name and id; an unnamed cluster stays grey.
   select count(*) into vcount from jsonb_array_elements(m->'places') place where place->>'venue_id'='gers-spillstone' and place->>'name'='Spillstone Coffee' and (place->>'count')::int=2;
   if vcount<>1 then raise exception 'venue pin missing on own map: %',m; end if;
   if not exists(select 1 from jsonb_array_elements(m->'places') place where place->>'venue_id' is null and place->>'name' is null and (place->>'count')::int=1) then raise exception 'grey pin missing on own map: %',m; end if;

   -- Grey-pin unlink restores each meal's own point.
   perform public.unlink_meal_venue(p1);
   select * into row from public.post_locations where post_id=p1;
   if row.lat<>mlat or row.lng<>mlng then raise exception 'grey-pin meal unlink wrong coords on p1'; end if;
   perform public.unlink_meal_venue(p2);
   select * into row from public.post_locations where post_id=p2;
   if row.lat<>(lat+0.0005) or row.lng<>(lng+0.0004) then raise exception 'grey-pin meal unlink wrong coords on p2'; end if;
   if exists(select 1 from public.posts where id in (p1,p2) and show_on_map) then raise exception 'grey-pin unlink left show_on_map on'; end if;

   insert into public.posts(id,user_id,caption,eaten_at,status,visibility,show_on_map) values(p6,u1,'no location','2026-12-23T12:00:00Z','ready','everyone',false);
   perform public.move_meal_to_venue(p6,'gers-spillstone',lat+0.0003,lng+0.0003);
   select * into row from public.post_locations where post_id=p6;
   if row.owner_lat is not null or row.owner_lng is not null then raise exception 'picker position stored as owner snapshot: % %',row.owner_lat,row.owner_lng; end if;
   perform public.unlink_meal_venue(p6);
   if exists(select 1 from public.post_locations where post_id=p6) then raise exception 'no-position unlink left a row'; end if;

   -- A saved meal position stays the owner snapshot when the picker sends a different point for distance only.
   perform public.move_meal_to_venue(p4,'gers-bannock',lat,lng);
   select * into row from public.post_locations where post_id=p4;
   if row.owner_lat is distinct from lat+0.05 or row.owner_lng is distinct from lng+0.05 then raise exception 'owner snapshot wrong when from differs: % %',row.owner_lat,row.owner_lng; end if;
   perform public.unlink_meal_venue(p4);
   select * into row from public.post_locations where post_id=p4;
   if row.lat<>(lat+0.05) or row.lng<>(lng+0.05) or row.place_id is not null then raise exception 'unlink restored picker point instead of meal: % %',row.lat,row.lng; end if;
   if not exists(select 1 from public.posts p where p.id=p6 and p.user_id=u1 and p.deleted_at is null and p.status='ready'
     and not exists(select 1 from public.post_locations l where l.post_id=p.id)) then raise exception 'p6 should count as no location'; end if;

   -- A refresh marks absent venues closed; a closed venue cannot be picked.
   perform set_config('request.jwt.claims','{}',true);
   n:=public.mark_closed_venues(array['gers-spillstone']);
   if n<>1 or not (select closed from public.venues where id='gers-spillstone') then raise exception 'venue not marked closed'; end if;
   if (select count(*) from public.venues where id='gers-spillstone')<>1 then raise exception 'venue deleted on refresh'; end if;
   perform set_config('request.jwt.claims',jsonb_build_object('sub',u1,'role','authenticated')::text,true);
   begin perform public.move_meal_to_venue(p4,'gers-spillstone'); raise exception 'closed venue accepted'; exception when sqlstate 'P0002' then null; end;
  end $test$;
  select 'venues-db: passed';rollback;`);
  assert.match(out, /venues-db: passed/);
});
