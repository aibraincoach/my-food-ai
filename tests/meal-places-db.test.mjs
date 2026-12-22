// Round 56 (#1592): the place rules that live in SQL, against the disposable stack.
import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {execFileSync} from 'node:child_process';
const database=process.env.TEST_SQL_DATABASE_URL??process.env.SUPABASE_DB_URL;
const local=process.env.MFA_TEST_DISPOSABLE==='1'&&database&&['127.0.0.1','localhost'].includes(new URL(database).hostname);
const psql=sql=>execFileSync('psql',['-XqAt','--dbname',database,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:30000,maxBuffer:1e6});

test('places: one same-place rule, matching, counts, move in one step, unlink, rename, owner only',{skip:!local},()=>{
 const owner=randomUUID(),other=randomUUID();
 // Home and Work are ~1.1 km apart; "near home" is ~100 m from Home (inside the rule), "far" ~200 m (outside).
 const sql=`begin;set local statement_timeout='20s';set local lock_timeout='2s';
 insert into auth.users(id)values('${owner}'),('${other}');
 insert into profiles(id,handle)values('${owner}','place-'||'${owner}'),('${other}','place-'||'${other}');
 do $proof$ declare a uuid;b uuid;c uuid;d uuid;e uuid;theirs uuid;home uuid;work uuid;n int;r record;begin
 if not public.same_place(35.0::double precision,139.0::double precision,35.0009::double precision,139.0::double precision) then raise exception 'rule: 100 m is the same place';end if;
 if public.same_place(35.0::double precision,139.0::double precision,35.0018::double precision,139.0::double precision) then raise exception 'rule: 200 m is not the same place';end if;
 if not public.same_place(35.0::double precision,139.0::double precision,35.001338::double precision,139.0::double precision) then raise exception 'rule: 149 m is the same place';end if;
 if public.same_place(35.0::double precision,139.0::double precision,35.001357::double precision,139.0::double precision) then raise exception 'rule: 151 m is not the same place';end if;
 insert into posts(user_id,caption,status)values('${owner}','a','ready')returning id into a;
 insert into posts(user_id,caption,status)values('${owner}','b','ready')returning id into b;
 insert into posts(user_id,caption,status)values('${owner}','c','ready')returning id into c;
 insert into posts(user_id,caption,status)values('${owner}','d','ready')returning id into d;
 insert into posts(user_id,caption,status)values('${owner}','e','ready')returning id into e;
 insert into posts(user_id,caption,status)values('${other}','x','ready')returning id into theirs;
 insert into post_locations(post_id,lat,lng,accuracy_m)values(a,35.0,139.0,10),(d,35.01,139.0,12),(theirs,35.0,139.0,5);
 perform set_config('request.jwt.claims',json_build_object('sub','${owner}','role','authenticated')::text,true);
 execute 'set local role authenticated';
 -- Name this place at meal a's point.
 home:=public.save_meal_place(a,' Home ');
 if (select name from owner_places where id=home)<>'Home' then raise exception 'name trimmed';end if;
 -- The next meal near Home is already Home; one farther away is not.
 execute 'reset role';
 insert into post_locations(post_id,lat,lng,accuracy_m)values(b,35.0009,139.0,8),(c,35.0018,139.0,8);
 execute 'set local role authenticated';
 if (select place_id from post_locations where post_id=b) is distinct from home then raise exception 'near meal not matched';end if;
 if (select place_id from post_locations where post_id=c) is not null then raise exception 'far meal matched';end if;
 -- Another person's meal at the same point never joins my place.
 if (select place_id from post_locations where post_id=theirs) is not null then raise exception 'cross-owner match';end if;
 -- Count: a and b (same place), not c, not theirs.
 if public.place_meal_count(home)<>2 then raise exception 'count %',public.place_meal_count(home);end if;
 -- Where I am now: a new place at a fresh point for meal d, which moves there.
 work:=public.save_meal_place(d,'Work',35.01,139.0,20);
 if public.place_meal_count(work)<>1 then raise exception 'work count';end if;
 -- Move a from Home to Work: Home -1, Work +1, a takes Work's point.
 perform public.move_meal_to_place(a,work);
 if public.place_meal_count(home)<>1 or public.place_meal_count(work)<>2 then raise exception 'move counts % %',public.place_meal_count(home),public.place_meal_count(work);end if;
 select * into r from post_locations where post_id=a;
 if r.lat<>35.01 or r.lng<>139.0 or r.accuracy_m<>20 or r.place_id<>work then raise exception 'moved point';end if;
 update public.posts set show_on_map=true where id=a;
 perform public.move_meal_to_place(a,home);
 if (select show_on_map from public.posts where id=a) then raise exception 'move clears show_on_map';end if;
 perform public.move_meal_to_place(a,work);
 -- A failed move changes nothing.
 begin perform public.move_meal_to_place(b,gen_random_uuid());raise exception 'moved to a missing place';exception when no_data_found then null;end;
 if (select place_id from post_locations where post_id=b)<>home or (select lat from post_locations where post_id=b)<>35.0009 then raise exception 'failed move changed the meal';end if;
 -- Add a place to a meal with no point: it takes the place's point.
 perform public.move_meal_to_place(e,home);
 if (select place_id from post_locations where post_id=e)<>home then raise exception 'add a place';end if;
 -- Remove the place: meal and point stay, only the link goes.
 perform public.unlink_meal_place(b);
 select * into r from post_locations where post_id=b;
 if r.place_id is not null or r.lat<>35.0009 then raise exception 'unlink';end if;
 -- Rename: every meal at the place shows the new name.
 perform public.rename_place(work,'Office');
 if (select count(*) from public.meal_place(a) where name='Office')<>1 or (select count(*) from public.meal_place(d) where name='Office')<>1 then raise exception 'rename';end if;
 -- Name rules: 40 code points pass, 41 fail; a meal without a point can't be named.
 perform public.rename_place(work,repeat('寿',40));
 begin perform public.rename_place(work,repeat('寿',41));raise exception '41 accepted';exception when check_violation then null;end;
 begin perform public.save_meal_place(c,'');raise exception 'empty name';exception when check_violation then null;end;
 -- Owner only: another person sees and changes nothing of mine.
 perform set_config('request.jwt.claims',json_build_object('sub','${other}','role','authenticated')::text,true);
 if exists(select 1 from owner_places) then raise exception 'other reads my places';end if;
 if exists(select 1 from public.my_places()) or exists(select 1 from public.meal_place(a)) then raise exception 'other reads my place functions';end if;
 if public.place_meal_count(home)<>0 then raise exception 'other counts my place';end if;
 begin perform public.move_meal_to_place(theirs,home);raise exception 'moved to my place';exception when no_data_found then null;end;
 begin perform public.rename_place(home,'Mine now');raise exception 'renamed my place';exception when no_data_found then null;end;
 begin perform public.unlink_meal_place(a);raise exception 'unlinked my meal';exception when no_data_found then null;end;
 begin insert into owner_places(user_id,name,lat,lng)values('${other}','x',0,0);raise exception 'client insert';exception when insufficient_privilege then null;end;
 execute 'reset role';
 if (select name from owner_places where id=home)<>'Home' then raise exception 'other changed my place';end if;
 end $proof$;select 'places-db-pass';rollback;`;
 assert.match(psql(sql),/places-db-pass/);
});

test('places: ready-only counts, show_on_map cleared on coord save, grouped map meals array',{skip:!local},()=>{
 const owner=randomUUID();
 const sql=`begin;set local statement_timeout='20s';set local lock_timeout='2s';
 insert into auth.users(id)values('${owner}');
 insert into profiles(id,handle)values('${owner}','place-'||'${owner}');
 do $proof$ declare a uuid;b uuid;c uuid;home uuid;work uuid;out jsonb;begin
 insert into posts(user_id,caption,status)values('${owner}','ready-meal','ready')returning id into a;
 insert into posts(user_id,caption,status)values('${owner}','wait-meal','waiting')returning id into b;
 insert into post_locations(post_id,lat,lng,accuracy_m)values(a,35.0,139.0,10),(b,35.0009,139.0,8);
 perform set_config('request.jwt.claims',json_build_object('sub','${owner}','role','authenticated')::text,true);
 execute 'set local role authenticated';
 home:=public.save_meal_place(a,'Home');
 if public.place_meal_count(home)<>1 then raise exception 'waiting meal counted';end if;
 update public.posts set show_on_map=true where id=a;
 work:=public.save_meal_place(a,'Work',35.01,139.0,12);
 if (select show_on_map from public.posts where id=a) then raise exception 'coord save left show_on_map';end if;
 insert into posts(user_id,caption,status)values('${owner}','g2','ready')returning id into c;
 insert into post_locations(post_id,lat,lng,place_id)values(c,35.01,139.0,work);
 perform public.group_meals(array[a,c],'UTC');
 update public.post_locations set place_id=null where post_id=c;
 out:=public.map_my_places();
 if exists(
  select 1 from jsonb_array_elements(out->'places') place
  where place->'meals' is null or jsonb_typeof(place->'meals')<>'array'
 ) then raise exception 'null or non-array meals: %',out;end if;
 if not exists(
  select 1 from jsonb_array_elements(out->'places') place
  where place->'meals' @> jsonb_build_array(jsonb_build_object('id',a::text))
 ) then raise exception 'key meal missing from map meals: %',out;end if;
 if (select count(*) from jsonb_array_elements(out->'places') place where (place->>'count')::int>0)<1 then
  raise exception 'expected at least one map place: %',out;end if;
 end $proof$;select 'places-pplx-pass';rollback;`;
 assert.match(psql(sql),/places-pplx-pass/);
});

test('map_public_areas hides a public meal near the poster saved place but keeps other eligible areas',{skip:!local},()=>{
 const owner=randomUUID(),other=randomUUID(),near=randomUUID(),farOwner=randomUUID(),farOther=randomUUID(),home=randomUUID();
 const sql=`begin;set local statement_timeout='20s';set local lock_timeout='2s';
 insert into auth.users(id)values('${owner}'),('${other}');
 insert into profiles(id,handle)values('${owner}','mp-'||'${owner}'),('${other}','mp-'||'${other}');
 insert into owner_places(id,user_id,name,lat,lng)values('${home}','${owner}','Home',35.65,139.7);
 insert into posts(id,user_id,caption,visibility,status,show_on_map,eaten_at)values
 ('${near}','${owner}','Near saved','everyone','ready',true,now()-interval '3 minutes'),
 ('${farOwner}','${owner}','Far pair','everyone','ready',true,now()-interval '4 minutes'),
 ('${farOther}','${other}','Far pair two','everyone','ready',true,now()-interval '2 minutes');
 insert into post_locations(post_id,lat,lng)values
 ('${near}',35.6509,139.7),
 ('${farOwner}',35.70,139.80),
 ('${farOther}',35.7001,139.8001);
 insert into post_media(post_id,storage_path,kind)values
 ('${near}','${owner}/${near}/0.jpg','photo'),
 ('${farOwner}','${owner}/${farOwner}/0.jpg','photo'),
 ('${farOther}','${other}/${farOther}/0.jpg','photo');
 update public.post_photo_screens set verdict='none',source_sha256=repeat('a',64),decided_at=now()
 where post_id in ('${near}'::uuid,'${farOwner}'::uuid,'${farOther}'::uuid);
 do $map$ declare n int;begin
 select count(*)::int into n from public.map_public_areas(35.64,139.69,35.71,139.81) a
 where '${near}'::uuid=any(a.meal_ids);
 if n<>0 then raise exception 'near-saved meal must not appear on public map';end if;
 if not exists(
  select 1 from public.map_public_areas(35.64,139.69,35.71,139.81) a
  where a.meal_count=2 and a.meal_ids @> array['${farOwner}'::uuid,'${farOther}'::uuid]
 ) then raise exception 'unaffected two-person area missing';end if;
 end $map$;select 'map-privacy-pass';rollback;`;
 assert.match(psql(sql),/map-privacy-pass/);
});
