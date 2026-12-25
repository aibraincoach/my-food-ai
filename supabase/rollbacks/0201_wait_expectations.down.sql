-- Rollback 0200: remove #1597 objects; re-apply 0116 writers if reports break.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

drop function if exists public.admin_feedback_totals(uuid);
drop function if exists public.meal_wait_stats(text);
drop function if exists public.record_meal_report(uuid, uuid, uuid, text, text, uuid, text, text, text[]);

alter table public.meal_reports drop constraint if exists meal_reports_reasons_check;
alter table public.meal_reports drop column if exists reasons;

create or replace function public.dismiss_hint(hint_key text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if hint_key is null or hint_key not in ('capture', 'thread', 'thumbs', 'modes') then raise exception 'Unknown hint'; end if;
  update public.profiles set hints_seen = array_append(hints_seen, hint_key)
    where id = auth.uid() and not (hint_key = any(hints_seen));
end;
$$;

commit;