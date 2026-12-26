-- #1597 record_meal_report: no finished analyze job → null duration (30-day meal).
begin;
set local client_encoding = 'UTF8';
set local statement_timeout = '30s';
do $test$
declare
  u uuid := gen_random_uuid();
  p uuid := gen_random_uuid();
  model uuid := gen_random_uuid();
  rev jsonb;
  request uuid := gen_random_uuid();
  report uuid;
  dur text;
begin
  insert into auth.users (id) values (u);
  insert into public.profiles (id, handle, role) values (u, 'old-' || u, 'user');
  insert into public.posts (id, user_id, status, created_at) values (p, u, 'ready', now() - interval '30 days');
  insert into public.post_comments (id, post_id, author, body) values (model, p, 'model', '{}');
  insert into public.post_items (post_id, name, source) values (p, 'Rice', 'model');
  perform set_config('request.jwt.claims', jsonb_build_object('sub', u, 'role', 'authenticated')::text, true);
  rev := public.feedback_revision(p);
  report := public.record_meal_report(
    p, request, model, rev->>'fingerprint', 'down', null, 'too_slow', 'note text',
    array['too_slow']::text[]
  );
  dur := (select snapshot->>'analysis_duration_ms' from public.meal_reports where id = report);
  if dur is not null then raise exception 'expected null duration, got %', dur; end if;
end $test$;
rollback;