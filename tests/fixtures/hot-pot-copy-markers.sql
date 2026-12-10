begin;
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

select set_config('request.jwt.claims','{"sub":"__USER__","role":"authenticated"}',true);
do $test$
declare p uuid:='__POST__';saved uuid;again uuid;copy uuid;before jsonb;after jsonb;marked integer;
begin
 if not exists(select 1 from posts where id=p and user_id='__USER__' and status='ready')then raise exception 'Fixture identity mismatch';end if;
 select count(*),jsonb_object_agg(i.name,n.source_ref)into marked,before from current_post_items i join item_nutrition n on n.post_item_id=i.id where i.post_id=p and n.source_ref like 'shared-pot:v1:%';
 if marked<>2 then raise exception 'Expected two shared items';end if;
 saved:=save_meal_from_post(p,'Synthetic marker copy proof');
 select jsonb_object_agg(value->>'name',value#>>'{nutrition,source_ref}')into after from saved_meals,jsonb_array_elements(items)where id=saved and value#>>'{nutrition,source_ref}'like'shared-pot:v1:%';
 if before is distinct from after then raise exception 'Save changed marker';end if;
 again:=log_post_again(p,now());
 select jsonb_object_agg(i.name,n.source_ref)into after from current_post_items i join item_nutrition n on n.post_item_id=i.id where i.post_id=again and n.source_ref like'shared-pot:v1:%';
 if before is distinct from after then raise exception 'Log again changed marker';end if;
 copy:=pg_temp.publish_saved_fixture(saved,now());
 select jsonb_object_agg(i.name,n.source_ref)into after from current_post_items i join item_nutrition n on n.post_item_id=i.id where i.post_id=copy and n.source_ref like'shared-pot:v1:%';
 if before is distinct from after then raise exception 'Saved log changed marker';end if;
end $test$;
commit;
