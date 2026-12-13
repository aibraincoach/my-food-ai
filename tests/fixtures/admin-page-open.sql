-- AUTHORED UNRUN: service-only roles, real RPCs, exact one audit, rollback all fixtures.
begin;
set local lock_timeout='1s';set local statement_timeout='5s';
do $test$
declare adm uuid:=gen_random_uuid();person uuid:=gen_random_uuid();other uuid:=gen_random_uuid();meal uuid:=gen_random_uuid();opening uuid;data jsonb;n bigint;kind text;
begin
 insert into auth.users(id,email)values(adm,'page-adm-'||adm||'@example.invalid'),(person,'page-person-'||person||'@example.invalid'),(other,'page-other-'||other||'@example.invalid');
 insert into public.profiles(id,handle,role)values(adm,'page-adm-'||adm,'admin'),(person,'page-person-'||person,'user'),(other,'page-other-'||other,'admin');
 insert into public.posts(id,user_id,caption,status,visibility)values(meal,person,'PAGE_PRIVATE_CANARY','ready','only_me');
 foreach kind in array array['person','feed','people','errors','access','audit']loop
  opening:=gen_random_uuid();select count(*)into n from public.admin_content_audit;
  execute 'set local role service_role';
  perform public.admin_record_open(adm,case when kind in('person','feed')then person else null end,kind,null,opening);
  case kind
   when 'person'then data:=public.admin_read_content(adm,kind,person,null,null,null,12,opening);
   when 'feed'then data:=public.admin_read_content(adm,kind,person,null,null,null,12,opening);
   when 'people'then data:=public.admin_console_people(adm,'everyone','',1,'UTC',now(),opening);
   when 'errors'then data:=public.admin_console_error_page(adm,1,now(),opening);
   when 'access'then data:=public.admin_console_access(adm,opening);
   when 'audit'then data:=public.admin_console_audit(adm,'',1,opening);
  end case;
  if data is null then raise exception 'Serving projection absent';end if;
  execute 'reset role';
  if(select count(*)from public.admin_content_audit)<>n+1 or(select count(*)from public.admin_content_audit where request_nonce=opening and actor_id=adm and surface=kind)<>1 then raise exception 'Page preflight plus serving RPC must record exactly one';end if;
 end loop;
 -- A receipt cannot retarget a private person or actor, nor be reused after role revocation.
 opening:=gen_random_uuid();execute 'set local role service_role';perform public.admin_record_open(adm,person,'person',null,opening);
 begin perform public.admin_read_content(adm,'person',other,null,null,null,12,opening);raise exception 'Nonce retarget allowed';exception when invalid_parameter_value then null;end;
 begin perform public.admin_read_content(other,'person',person,null,null,null,12,opening);raise exception 'Nonce actor substitution allowed';exception when invalid_parameter_value then null;end;
 begin perform public.admin_record_open(adm,person,'feed',null,opening);raise exception 'Nonce surface substitution allowed';exception when invalid_parameter_value then null;end;
 begin perform public.admin_record_open(adm,person,'person',meal,opening);raise exception 'Nonce object substitution allowed';exception when invalid_parameter_value then null;end;
 execute 'reset role';update public.profiles set role='user'where id=adm;execute 'set local role service_role';
 begin perform public.admin_read_content(adm,'person',person,null,null,null,12,opening);raise exception 'Revoked actor reused nonce';exception when insufficient_privilege then null;end;
 execute 'reset role';update public.profiles set role='admin'where id=adm;
 -- No forwarded context means independent API transactions, never a deduplicated page.
 select count(*)into n from public.admin_content_audit;execute 'set local role service_role';
 data:=public.admin_read_content(adm,'meal',null,meal);if data#>>'{posts,0,caption}'is distinct from 'PAGE_PRIVATE_CANARY'then raise exception 'Real private API data changed';end if;
 perform public.admin_read_content(adm,'meal',null,meal);
 execute 'reset role';if(select count(*)from public.admin_content_audit)<>n+2 then raise exception 'Independent API reads were deduplicated';end if;
 foreach kind in array array['anon','authenticated']loop
  execute format('set local role %I',kind);
  begin perform public.admin_record_open(adm,person,'person',null,gen_random_uuid());raise exception 'Client preflight execute permitted';exception when insufficient_privilege then null;end;
  begin perform 1 from public.admin_content_audit;raise exception 'Client audit read permitted';exception when insufficient_privilege then null;end;
  execute 'reset role';
 end loop;
 -- Refusing the insertion leaves no row and no returned private projection.
 select count(*)into n from public.admin_content_audit;
 execute 'create function pg_temp.reject_page_open()returns trigger language plpgsql as $b$begin raise exception ''PAGE_OPEN_AUDIT_REFUSAL'';end$b$';
 execute 'create trigger page_open_refusal before insert on public.admin_content_audit for each row execute function pg_temp.reject_page_open()';
 execute 'set local role service_role';
 begin perform public.admin_record_open(adm,person,'person',null,gen_random_uuid());raise exception 'Preflight refusal accepted';exception when raise_exception then if sqlerrm<>'PAGE_OPEN_AUDIT_REFUSAL'then raise;end if;end;
 begin perform public.admin_read_content(adm,'person',person);raise exception 'Atomic refusal returned private data';exception when raise_exception then if sqlerrm<>'PAGE_OPEN_AUDIT_REFUSAL'then raise;end if;end;
 execute 'reset role';if(select count(*)from public.admin_content_audit)<>n then raise exception 'Failed audit row committed';end if;
end$test$;
rollback;
