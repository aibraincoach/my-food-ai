-- #1597 admin feedback totals. Disposable UTF8 transaction; rolls back.
begin;
set local client_encoding = 'UTF8';
set local statement_timeout = '30s';
set local lock_timeout = '1s';
do $test$
declare
  owner uuid := gen_random_uuid();
  admin uuid := gen_random_uuid();
  user1 uuid := gen_random_uuid();
  p1 uuid := gen_random_uuid();
  p2 uuid := gen_random_uuid();
  p3 uuid := gen_random_uuid();
  m1 uuid := gen_random_uuid();
  m2 uuid := gen_random_uuid();
  m3 uuid := gen_random_uuid();
  rev1 jsonb;
  rev2 jsonb;
  rev3 jsonb;
  totals jsonb;
  lists jsonb;
  entry jsonb;
  photo uuid := gen_random_uuid();
begin
  insert into auth.users (id) values (owner), (admin), (user1);
  insert into public.profiles (id, handle, role) values
    (owner, 'owner-' || owner, 'owner'),
    (admin, 'admin-' || admin, 'admin'),
    (user1, 'user-' || user1, 'user');
  insert into public.posts (id, user_id, status) values (p1, user1, 'ready'), (p2, user1, 'ready'), (p3, user1, 'ready');
  insert into public.post_comments (id, post_id, author, body) values (m1, p1, 'model', '{}'), (m2, p2, 'model', '{}'), (m3, p3, 'model', '{}');
  insert into public.post_items (post_id, name, source) select id, 'Food', 'model' from public.posts where id in (p1,p2,p3);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', user1, 'role', 'authenticated')::text, true);
  rev1 := public.feedback_revision(p1);
  rev2 := public.feedback_revision(p2);
  rev3 := public.feedback_revision(p3);
  perform public.save_revision_feedback(p1, m1, rev1->>'fingerprint', 'down');
  perform public.save_revision_feedback(p2, m2, rev2->>'fingerprint', 'down');
  perform public.save_revision_feedback(p3, m3, rev3->>'fingerprint', 'down');
  perform public.record_meal_report(p1, gen_random_uuid(), m1, rev1->>'fingerprint', 'down', null, 'too_slow', '', array['too_slow']::text[]);
  perform public.record_meal_report(p2, gen_random_uuid(), m2, rev2->>'fingerprint', 'down', null, 'too_slow', '', array['too_slow','wrong_food']::text[]);
  totals := public.admin_feedback_totals(owner);
  -- p1 too slow; p2 too slow and wrong food; p3 no reason. Every ticked reason counts.
  if not totals @> '[{"days":7,"key":"thumbs_down","count":3},{"days":7,"key":"too_slow","count":2},{"days":7,"key":"data_wrong","count":1},{"days":7,"key":"no_reason","count":1}]'::jsonb
    or totals @> '[{"days":7,"key":"other_reason"}]'::jsonb then raise exception 'totals: %', totals; end if;
  -- Up and down again on the same numbers: the reasons sent before still say what was wrong. The list shows them too.
  update public.post_feedback set created_at = now() + interval '1 second' where post_id = p1;
  if public.admin_feedback_totals(owner) is distinct from totals then raise exception 'totals and list disagree: %', public.admin_feedback_totals(owner); end if;
  perform public.record_meal_report(p1, gen_random_uuid(), m1, rev1->>'fingerprint', 'numbers', null, 'high', '');
  lists := public.admin_report_lists(owner, 1000, 1000);
  if (select count(*) from jsonb_array_elements(lists->'down') e where e->>'user_id' = user1::text) <> 3
    or (select count(*) from jsonb_array_elements(lists->'numbers') e where e->>'user_id' = user1::text) <> 1 then raise exception 'lists: %', lists; end if;
  select e into entry from jsonb_array_elements(lists->'down') e where e->>'post_id' = p3::text;
  if entry->'id' <> 'null'::jsonb or entry->>'reason' <> 'none' or entry->>'meal_kind' <> 'typed' or entry->>'handle' is null then raise exception 'thumbs-down without a reason: %', entry; end if;
  if jsonb_array_length(public.admin_report_lists(owner, 1, 1)->'down') <> 2 then raise exception 'one more row than asked says there is more'; end if;
  -- A photo is named only while others may see it.
  insert into public.post_media (id, post_id, storage_path, kind, position) values (photo, p2, user1 || '/' || p2 || '/0.jpg', 'photo', 0);
  if (select e->>'photo_id' from jsonb_array_elements(public.admin_report_lists(owner)->'down') e where e->>'post_id' = p2::text) is distinct from
     (select v.id::text from public.shown_photos v where v.id = photo) then raise exception 'photo of a meal others see'; end if;
  insert into public.post_photo_screens (media_id, post_id, source_sha256, verdict) values (photo, p2, null, 'pending') on conflict (media_id) do update set source_sha256 = null, verdict = 'pending';
  if (select e->>'photo_id' from jsonb_array_elements(public.admin_report_lists(owner)->'down') e where e->>'post_id' = p2::text) is not null then raise exception 'a photo still being checked is shown'; end if;
  if exists (select 1 from jsonb_array_elements(public.admin_report_lists(admin)->'down') e where e->>'post_id' = p2::text) then raise exception 'an admin sees a report of a held meal'; end if;
  -- A meal we took down keeps its photo to itself, also when that photo passed the check.
  update public.post_photo_screens set source_sha256 = repeat('a', 64), verdict = 'none' where media_id = photo;
  if (select e->>'photo_id' from jsonb_array_elements(public.admin_report_lists(owner)->'down') e where e->>'post_id' = p2::text) is distinct from photo::text then raise exception 'a photo that passed is named'; end if;
  insert into public.photo_screen_decisions (actor_id, post_id, media_id, generation, source_sha256, action, verdict, inspection_id)
    values (owner, p2, photo, gen_random_uuid(), repeat('a', 64), 'remove', 'violence', gen_random_uuid());
  if (select e->>'photo_id' from jsonb_array_elements(public.admin_report_lists(owner)->'down') e where e->>'post_id' = p2::text) is not null then raise exception 'a photo of a meal we took down is shown'; end if;
  begin perform public.admin_report_lists(user1); raise exception 'ordinary user reads the lists'; exception when sqlstate '42501' then null; end;
  if has_function_privilege('authenticated', 'public.admin_report_lists(uuid,integer,integer)', 'execute') then raise exception 'lists open to signed-in users'; end if;
  begin perform public.admin_feedback_totals(user1); raise exception 'ordinary user allowed'; exception when sqlstate '42501' then null; end;
  begin perform public.admin_feedback_totals(admin); raise exception 'non-owner admin allowed'; exception when sqlstate '42501' then null; end;
end $test$;
rollback;