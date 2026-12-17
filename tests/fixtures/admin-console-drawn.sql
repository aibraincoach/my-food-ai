-- AUTHORED UNRUN. Only disposable SQL role/catalog proof; no account sign-in.
begin;
set local lock_timeout='1s';set local statement_timeout='5s';
do $test$
declare adm uuid:=gen_random_uuid();person uuid:=gen_random_uuid();other uuid:=gen_random_uuid();meal uuid:=gen_random_uuid();comment uuid:=gen_random_uuid();data jsonb;n bigint;feed_before bigint;before_state jsonb;after_state jsonb;
begin
 insert into auth.users(id,email,created_at,last_sign_in_at)values(adm,'admin-'||adm||'@example.invalid',now(),now()),(person,'literal%_'||person||'@example.invalid',now(),now()),(other,'other-'||other||'@example.invalid',now()-interval '2 days',null);
 insert into public.profiles(id,handle,role)values(adm,'adm-'||adm,'admin'),(person,'person-'||person,'user'),(other,'other-'||other,'user');
 insert into public.posts(id,user_id,caption,status,visibility)values(meal,person,'Private drawn fixture','ready','only_me');
 insert into public.post_comments(id,post_id,author,body)values(comment,meal,'user','Private correction');
 insert into public.follows(follower_id,followee_id,status)values(person,other,'accepted');
 insert into public.upload_failures(user_id,post_id,kind,stage,status)values(person,meal,'attachment','attach','503'),(person,meal,'attachment','attach','503');
 execute 'set local role authenticated';
 perform set_config('request.jwt.claims',jsonb_build_object('sub',person,'role','authenticated')::text,true);
 insert into public.upload_failures(user_id,kind,stage,detail,bytes,mime) values
  (person,'new-meal','encode','photoDecodeFailed',123,'image/heic'),
  (person,'label','encode','photoCanvasFailed',234,'image/png'),
  (person,'profile-photo','encode','photoExportFailed',345,'image/jpeg');
 begin
  insert into public.upload_failures(user_id,kind,stage,detail,bytes) values(person,'label','encode','unstructured detail',1);
  raise exception 'Unstructured preparation report permitted';
 exception when check_violation then null;
 end;
 execute 'reset role';
 perform set_config('request.jwt.claims','{}',true);
 insert into public.jobs(post_id,kind,status,error)values(meal,'analyze','error','worker error.');
 select count(*)into n from public.admin_content_audit;
 execute 'set local role service_role';
 data:=public.admin_console_people(adm,'everyone','literal%_',1,'UTC',now());
 if jsonb_array_length(data->'people')<>1 or data#>>'{people,0,id}'is distinct from person::text then raise exception 'Literal email search wrong';end if;
 data:=public.admin_console_people(adm,'joined','person-'||person,1,'UTC',now());
 if data#>>'{people,0,meals}'is distinct from '1'then raise exception 'Meals fact missing';end if;
 data:=public.admin_console_people(adm,'active','person-'||person,1,'UTC',now());
 if data->>'total'is distinct from '1'then raise exception 'Recorded recent active missing';end if;
 data:=public.admin_console_error_page(adm,1,now());
 if not exists(select 1 from jsonb_array_elements(data->'errors')e where e->>'user_id'=person::text and e->>'count'='2' and e->>'code'='upload') then raise exception 'Grouped real upload errors missing';end if;
 if (select count(*) from jsonb_array_elements(data->'errors')e where e->>'user_id'=person::text
   and e->>'area'='upload' and e->>'post_id' is null and e->>'count'='1'
   and e->>'code' in ('new-meal/photoDecodeFailed','label/photoCanvasFailed','profile-photo/photoExportFailed')) <> 3
 then raise exception 'Preparation failures missing from admin Errors'; end if;
 if not exists(select 1 from jsonb_array_elements(data->'errors')e where e->>'user_id'=person::text and e->>'code'='worker')then raise exception 'Safe generic worker code missing';end if;
 data:=public.admin_console_person(adm,person,array[meal]);
 if data->>'comments'is distinct from '1' or data->>'following'is distinct from '1' or data#>>'{meals,0,comments}'is distinct from '1' then raise exception 'Private person actual facts missing';end if;
 if data?'reactions'or data::text like '%after-sign-up%'then raise exception 'Unrecorded metric invented';end if;
 begin perform public.admin_console_people(person,'everyone','',1,'UTC',now());raise exception 'Nonadmin read permitted';exception when insufficient_privilege then null;end;
 begin perform public.admin_console_people(adm,'invented','',1,'UTC',now());raise exception 'Invalid filter permitted';exception when invalid_parameter_value then null;end;
 execute 'reset role';
 if(select count(*)from public.admin_content_audit)<>n+5 then raise exception 'Expected one audit per successful private projection';end if;
 execute 'set local role authenticated';
 begin perform public.admin_console_people(adm,'everyone','',1,'UTC',now());raise exception 'Authenticated direct service RPC allowed';exception when insufficient_privilege then null;end;
 execute 'reset role';
 -- Whole person content+facts is a single look/transaction, with no independent metric read.
 select count(*)into n from public.admin_content_audit;
 execute 'set local role service_role';
 data:=public.admin_read_content(adm,'person',person);
 if data#>>'{facts,comments}'is distinct from '1' or data#>>'{posts,0,id}'is distinct from meal::text then raise exception 'Single person look did not include full content/facts';end if;
 execute 'reset role';
 if(select count(*)from public.admin_content_audit)<>n+1 then raise exception 'Person open must audit exactly once';end if;
 -- Notifications are computed from incoming pending follows, not a separate read flag.
 insert into public.follows(follower_id,followee_id,status)values(other,person,'pending');
 select jsonb_build_object('profiles',(select jsonb_agg(to_jsonb(p)order by id)from public.profiles p where id in(person,other)), 'follows',(select jsonb_agg(to_jsonb(f)order by follower_id,followee_id)from public.follows f where follower_id=person or followee_id=person))into before_state;
 select count(*)into n from public.admin_content_audit;
 select count(*)into feed_before from public.admin_content_audit where actor_id=adm and surface='feed';
 execute 'set local role service_role';
 perform public.admin_read_content(adm,'feed',person);
 data:=public.admin_console_access(adm);
 if not exists(select 1 from jsonb_array_elements(data)e where e->>'id'=adm::text and e->'since'='null'::jsonb and e->'added_by_owner'='null'::jsonb)then raise exception 'Legacy role invented Since/Note';end if;
 data:=public.admin_console_audit(adm,'person-'||person,1);
 if data->>'total'is distinct from '3'then raise exception 'Audit search did not return all person/feed looks';end if;
 begin perform public.admin_console_access(person);raise exception 'Ordinary user can read access';exception when insufficient_privilege then null;end;
 begin perform public.admin_console_audit(person,'',1);raise exception 'Ordinary user can read audit';exception when insufficient_privilege then null;end;
 begin perform public.admin_console_person_facts(adm,person,array[meal]);raise exception 'Private facts helper granted';exception when insufficient_privilege then null;end;
 begin update public.admin_content_audit set surface='feed';raise exception 'Service audit update allowed';exception when insufficient_privilege then null;end;
 begin delete from public.admin_content_audit;raise exception 'Service audit delete allowed';exception when insufficient_privilege then null;end;
 execute 'reset role';
 if(select count(*)from public.admin_content_audit)<>n+3 then raise exception 'Feed, Access and Audit must each audit once';end if;
 if(select count(*)from public.admin_content_audit where actor_id=adm and surface='feed')<>feed_before+1 then raise exception 'Feed open must audit exactly once';end if;
 select jsonb_build_object('profiles',(select jsonb_agg(to_jsonb(p)order by id)from public.profiles p where id in(person,other)), 'follows',(select jsonb_agg(to_jsonb(f)order by follower_id,followee_id)from public.follows f where follower_id=person or followee_id=person))into after_state;
 if before_state is distinct from after_state or(select count(*)from public.follows where followee_id=person and status='pending')<>1 then raise exception 'Feed look changed seen/follow/notification state';end if;
 execute 'set local role authenticated';
 begin update public.admin_content_audit set surface='feed';raise exception 'Client audit update allowed';exception when insufficient_privilege then null;end;
 begin delete from public.admin_content_audit;raise exception 'Client audit delete allowed';exception when insufficient_privilege then null;end;
 execute 'reset role';
 -- Audit failure must abort before returning any private projection.
 execute 'create function pg_temp.reject_drawn_audit()returns trigger language plpgsql as $b$begin raise exception ''DRAWN_AUDIT_REFUSAL'';end$b$';
 execute 'create trigger drawn_audit_refusal before insert on public.admin_content_audit for each row execute function pg_temp.reject_drawn_audit()';
 begin perform public.admin_console_person(adm,person,array[meal]);raise exception 'Audit refusal released private facts';exception when raise_exception then if sqlerrm<>'DRAWN_AUDIT_REFUSAL'then raise;end if;end;
end$test$;
rollback;
