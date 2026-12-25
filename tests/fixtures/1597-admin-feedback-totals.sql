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
  if totals @> '[{"days":7,"key":"too_slow_only","count":1}]'::jsonb = false then raise exception 'too_slow_only missing'; end if;
  if totals @> '[{"days":7,"key":"no_reason","count":1}]'::jsonb = false then raise exception 'no_reason missing'; end if;
  begin perform public.admin_feedback_totals(user1); raise exception 'ordinary user allowed'; exception when sqlstate '42501' then null; end;
  begin perform public.admin_feedback_totals(admin); raise exception 'non-owner admin allowed'; exception when sqlstate '42501' then null; end;
end $test$;
rollback;