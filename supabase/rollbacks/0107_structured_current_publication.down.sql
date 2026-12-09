-- Remove only the three unmodified structured publication overloads.
-- Stored comments and existing text/structured base writers remain intact.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
do $restore$
declare expected record;
begin
 for expected in select * from (values
  ('public.persist_analysis_with_facts(uuid,uuid,jsonb,jsonb,jsonb,text,text,boolean,boolean,jsonb)','af418eb61f8f2e1cd5438633003da248'),
  ('public.persist_food_removal_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,jsonb,jsonb)','a7d7106aded5a7b4f121b26a819d8b32'),
  ('public.persist_food_photo_correction(uuid,uuid,uuid[],jsonb,jsonb,jsonb,uuid[],uuid[])','18a87b714392281e1c11a02fbdd44b47')
 ) as pinned(signature,body_md5) loop
  if (select md5(prosrc) from pg_proc where oid=to_regprocedure(expected.signature)) is distinct from expected.body_md5 then
   raise exception '0107 rollback unexpected or missing overload: %',expected.signature;
  end if;
 end loop;
end $restore$;
drop function public.persist_food_photo_correction(uuid,uuid,uuid[],jsonb,jsonb,jsonb,uuid[],uuid[]);
drop function public.persist_food_removal_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,jsonb,jsonb);
drop function public.persist_analysis_with_facts(uuid,uuid,jsonb,jsonb,jsonb,text,text,boolean,boolean,jsonb);
notify pgrst,'reload schema';
commit;
