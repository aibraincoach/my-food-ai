import test from 'node:test';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {actor, anon, check, run} from './sharing-helpers.mjs';
import * as mapLib from '../../src/lib/map/map.ts';

const ALLOWED = (ids) => `update public.post_photo_screens set verdict='none',source_sha256=repeat('a',64),decided_at=now() where post_id in (${ids.map(id => `'${id}'`).join(',')});`;

function setup() {
  const owner = randomUUID(), follower = randomUUID();
  const p = {
    a1: randomUUID(), a2: randomUUID(), solo: randomUUID(),
    off: randomUUID(), off2: randomUUID(), followers: randomUUID(), deleted: randomUUID(), processing: randomUUID(),
    noLocation: randomUUID(),
  };
  const sql = `
    insert into auth.users(id) values ('${owner}'),('${follower}');
    insert into public.profiles(id,handle) values ('${owner}','map_${owner.slice(0,8)}'),('${follower}','map_${follower.slice(0,8)}');
    insert into public.posts(id,user_id,caption,visibility,status,deleted_at,show_on_map,eaten_at) values
      ('${p.a1}','${owner}','Ramen','everyone','ready',null,true,now()-interval '10 minutes'),
      ('${p.a2}','${follower}','Rice','everyone','ready',null,true,now()-interval '5 minutes'),
      ('${p.solo}','${owner}','Solo','everyone','ready',null,true,now()-interval '6 minutes'),
      ('${p.off}','${owner}','Off','everyone','ready',null,false,now()-interval '7 minutes'),
      ('${p.off2}','${follower}','Off two','everyone','ready',null,false,now()-interval '8 minutes'),
      ('${p.followers}','${owner}','Followers','followers','ready',null,true,now()-interval '9 minutes'),
      ('${p.deleted}','${owner}','Deleted','everyone','ready',now(),true,now()-interval '11 minutes'),
      ('${p.processing}','${owner}','Processing','everyone','processing',null,true,now()-interval '12 minutes'),
      ('${p.noLocation}','${owner}','No location','everyone','ready',null,false,now()-interval '13 minutes');
    insert into public.post_locations(post_id,lat,lng) values
      ('${p.a1}',35.6500,139.7000),('${p.a2}',35.6501,139.7001),
      ('${p.solo}',35.7000,139.8000),
      ('${p.off}',35.7500,139.8500),('${p.off2}',35.7501,139.8501),
      ('${p.followers}',35.8000,139.9000),
      ('${p.deleted}',35.8200,139.9200),
      ('${p.processing}',35.8400,139.9400);
    insert into public.post_media(post_id,storage_path,kind) values
      ${[p.a1, p.a2, p.solo, p.off, p.off2, p.followers, p.deleted, p.processing].map(id => `('${id}','${owner}/${id}/0.jpg','photo')`).join(',')};
    ${ALLOWED([p.a1, p.a2, p.solo, p.off, p.off2, p.followers, p.deleted, p.processing])}
  `;
  return {owner, follower, p, sql};
}

test('area map returns only areas with at least two different people and never returns meal coordinates', () => {
  const {sql, owner, follower, p} = setup();
  const areaOfA = `(reset role; select public.map_area_id(35.6500,139.7000))`;
  run(sql + `
    reset role;
    ${check(`(select public.map_area_id(35.6500,139.7000)=public.map_area_id(35.6501,139.7001))`, 'two nearby meals must share one 500 m area')}
    reset role;
    ${check(`public.map_area_id(35.6500,139.7000)<>public.map_area_id(35.7000,139.8000)`, 'far meals must not share an area')}
    ${anon}
    ${check(`(select count(*)=1 from public.map_public_areas(35.5,139.6,35.9,139.95))`, 'one-person, switched-off, followers-only, deleted and processing meals must not create areas')}
    ${check(`(select area_id=${areaOfA} and meal_count=2 and meal_ids=array['${p.a2}'::uuid,'${p.a1}'::uuid] from public.map_public_areas(35.5,139.6,35.9,139.95))`, 'area meals must be the two public switched-on meals newest first')}
    ${check(`(select center_lat<>35.6500 and center_lng<>139.7000 from public.map_public_areas(35.5,139.6,35.9,139.95))`, 'area centre must be a grid point, not a meal coordinate')}
    ${check(`(select pg_get_function_result('public.map_public_areas(double precision,double precision,double precision,double precision)'::regprocedure) not like '%lat double precision, lng double precision%')`, 'the RPC must not expose per-meal lat/lng')}
    ${check(`exists(select 1 from public.posts where id='${p.a1}' and show_on_map)`, 'the switch stays on the row only')}
    ${'reset role;' + actor(follower)}
    ${check(`(select meal_count=2 from public.map_public_areas(35.5,139.6,35.9,139.95))`, 'signed-in viewers see the same two-person area')}
    ${check(`(select count(*)=0 from public.map_public_areas(35.5,139.6,35.9,139.95) where meal_ids @> array['${p.followers}'::uuid])`, 'followers-only meal never appears')}
    ${check(`(select count(*)=0 from public.map_public_areas(35.5,139.6,35.9,139.95) where meal_ids @> array['${p.deleted}'::uuid,'${p.processing}'::uuid])`, 'deleted or unfinished meals never appear')}
  `);
  // One poster with two meals in the same area is still one person.
  run(sql + `
    insert into public.posts(id,user_id,caption,visibility,status,show_on_map,eaten_at) values ('${randomUUID()}','${owner}','Second','everyone','ready',true,now());
    update public.posts set user_id='${owner}' where id='${p.a2}';
    ${anon}
    ${check(`(select count(*)=0 from public.map_public_areas(35.5,139.6,35.9,139.95) where meal_ids @> array['${p.a1}'::uuid])`, 'two meals from one person are not an area')}
  `);
});

test('the owner map is owner-only, groups unnamed places, and counts meals with no location', () => {
  const {sql, owner, follower, p} = setup();
  run(sql + `
    insert into public.posts(id,user_id,caption,visibility,status,show_on_map,eaten_at) values
      ('${randomUUID()}','${owner}','Same cell','only_me','ready',false,now()-interval '1 minute');
    insert into public.post_locations(post_id,lat,lng)
      select id,35.6502,139.7002 from public.posts where caption='Same cell';
    ${anon}
    do $$begin
      begin
        perform * from public.map_my_places();
        raise exception 'anonymous read the owner map';
      exception when insufficient_privilege then null;
      end;
    end$$;
    ${'reset role;' + actor(follower)}
    ${check(`(select jsonb_array_length(public.map_my_places()->'places')=2)`, 'another account reads only its own map')}
    ${check(`(select bool_and((place->>'count')::int=1) from jsonb_array_elements(public.map_my_places()->'places') place)`, 'another account must not see the owner meals')}
    ${'reset role;' + actor(owner)}
    ${check(`(select jsonb_array_length(public.map_my_places()->'places')=4)`, 'owner map groups meals into four places')}
    ${check(`(select (public.map_my_places()->'noLocation')::int=1)`, 'owner map counts meals with no location')}
    ${check(`(select (place->>'count')::int=2 from jsonb_array_elements(public.map_my_places()->'places') place where place->'meals' @> jsonb_build_array(jsonb_build_object('id','${p.a1}')))`, 'same-cell owner meals are grouped')}
    ${check(`not (public.map_my_places()->'places'->0->'meals'->0 ? 'lat') and not (public.map_my_places()->'places'->0->'meals'->0 ? 'lng')`, 'meal rows never carry coordinates')}
  `);
});

test('show on the map requires a public ready meal with a location, is owner-only, and clears when the audience narrows', () => {
  const {sql, owner, follower, p} = setup();
  run(sql + `
    ${actor(owner)}
    do $$begin
      begin
        perform public.set_post_show_on_map('${p.noLocation}',true);
        raise exception 'a meal without location was accepted on the map';
      exception when invalid_parameter_value then null;
      end;
    end$$;
    ${check(`public.set_post_show_on_map('${p.off}',true) is true`, 'a public ready meal with a location can be turned on')}
    ${check(`(select show_on_map from public.posts where id='${p.off}')`, 'switch stored')}
    update public.posts set visibility='followers' where id='${p.off}';
    ${check(`not (select show_on_map from public.posts where id='${p.off}')`, 'narrowing the audience turns the switch off')}
    do $$begin
      begin
        perform public.set_post_show_on_map('${p.followers}',true);
        raise exception 'followers-only meal accepted on the map';
      exception when invalid_parameter_value then null;
      end;
    end$$;
    ${'reset role;' + actor(follower)}
    do $$begin
      begin
        perform public.set_post_show_on_map('${p.a1}',true);
        raise exception 'another account changed the switch';
      exception when insufficient_privilege then null;
      end;
    end$$;
  `);
});

test('posting carries show_on_map only for an Everyone meal with a saved location', () => {
  const {sql, owner} = setup();
  const withLoc = randomUUID(), followers = randomUUID(), noLoc = randomUUID();
  const reserve = (id, loc, audience, show) => `select public.publish_authored_post('upload_reserve', jsonb_build_object(
      'p_operation_id','${id}','p_user_id','${owner}','p_caption','Posted','p_eaten_at',now(),
      'p_shots','[]'::jsonb,'p_location',${loc ? "'{\"lat\":35.65,\"lng\":139.7,\"accuracy_m\":10}'::jsonb" : 'null::jsonb'},
      'p_not_eaten_positions','[]'::jsonb,'p_save_as_meal',false,'p_render_zone','UTC',
      'p_versioned_upload',true,'p_audience',${audience ? "'" + audience + "'" : 'null'},'p_show_on_map',${show}), 'en');
    select public.publish_uploaded_post('${id}','${owner}');`;
  run(sql + `
    ${reserve(withLoc, true, 'everyone', 'true')}
    ${reserve(followers, true, 'followers', 'true')}
    ${reserve(noLoc, false, null, 'false')}
    ${check(`(select visibility='everyone' and show_on_map from public.posts where id='${withLoc}')`, 'public meal with location keeps the switch')}
    ${check(`(select visibility='followers' and not show_on_map from public.posts where id='${followers}')`, 'followers meal never stays on the map')}
    ${check(`(select not show_on_map from public.posts where id='${noLoc}')`, 'meal without location is not on the map')}
    do $$begin
      begin
        perform public.publish_authored_post('upload_reserve', jsonb_build_object(
          'p_operation_id','${randomUUID()}','p_user_id','${owner}','p_caption','Bad','p_eaten_at',now(),
          'p_shots','[]'::jsonb,'p_location','null'::jsonb,'p_not_eaten_positions','[]'::jsonb,
          'p_save_as_meal',false,'p_render_zone','UTC','p_versioned_upload',true,'p_audience','everyone','p_show_on_map',true), 'en');
        raise exception 'show_on_map accepted without a location';
      exception when invalid_parameter_value then null;
      end;
    end$$;
  `);
});

// The own-map reader is fed exactly what the database function returns (not a
// hand-written object): the camelCase key the reader requires must come from SQL.
test('the own-map reader accepts the real map_my_places() output', () => {
  const f = setup();
  const out = run(f.sql + ALLOWED([f.p.a1, f.p.a2, f.p.solo, f.p.noLocation]) + actor(f.owner) + "select public.map_my_places()::text;\n");
  const lines = out.split('\n').map(l => l.trim()).filter(l => l.startsWith('{'));
  assert.ok(lines.length >= 1, 'map_my_places returned JSON');
  const parsed = mapLib.parseOwnMapResponse(JSON.parse(lines.at(-1)));
  assert.ok(parsed, 'reader accepts the database function output');
  assert.equal(parsed.noLocation, 1, 'owner map counts the one meal with no location');
  assert.ok(parsed.places.length >= 1, 'owner map has places');
});
