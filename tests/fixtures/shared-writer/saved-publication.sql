-- Disposable SQL fixtures only. Supplies already-approved fixture facts to the
-- current service publisher; never installed in public or used by application code.
create function pg_temp.publish_saved_fixture(p_saved uuid,p_time timestamptz,p_operation uuid default gen_random_uuid(),p_items jsonb default null,p_intake jsonb default '[]')returns uuid
language plpgsql security definer set search_path=public,pg_temp as $fixture$
declare prepared jsonb;claims text:=current_setting('request.jwt.claims',true);result uuid;
begin
 prepared:=public.prepare_saved_copy_operation(p_operation,p_saved,p_time,'UTC');
 if prepared->>'post_id' is not null then return (prepared->>'post_id')::uuid;end if;
 perform set_config('request.jwt.claims',jsonb_build_object('role','service_role','sub',prepared->>'owner_id')::text,true);
 result:=public.publish_resolved_saved_copy_operation(p_operation,p_saved,p_time,'UTC',(prepared->>'owner_id')::uuid,prepared->'snapshot',prepared->'record_sources',coalesce(p_items,prepared#>'{snapshot,items}'),p_intake,prepared->>'version');
 perform set_config('request.jwt.claims',claims,true);
 return result;
end $fixture$;

do $fixture_acl$begin execute format('grant usage on schema %I to authenticated,service_role',(select nspname from pg_namespace where oid=pg_my_temp_schema()));end $fixture_acl$;
