-- Migration-ordered only, not exposed to service/admin/client roles.
-- One bounded batch; no runtime scheduler or automatic repeat.
begin;
set local lock_timeout='1s';set local statement_timeout='5s';
do $$begin
 if current_user<>(select pg_get_userbyid(relowner)from pg_class where oid='public.admin_content_audit'::regclass)then raise exception 'Migration role required'using errcode='42501';end if;
end$$;
with expired as(select id from public.admin_content_audit where viewed_at<clock_timestamp()-interval '1 year'order by viewed_at,id limit 1000 for update skip locked),removed as(delete from public.admin_content_audit a using expired e where a.id=e.id returning a.id)select count(*)as deleted_audit_rows from removed;
commit;
