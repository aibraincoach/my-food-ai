begin;
set local lock_timeout='1s';set local statement_timeout='5s';
do $test$
declare adm uuid:=gen_random_uuid();person uuid:=gen_random_uuid();other uuid:=gen_random_uuid();
 exadmin uuid:=gen_random_uuid();
 token uuid;person_token uuid;revoked_token uuid;exadmin_token uuid;
 p_text uuid:=gen_random_uuid();p_photo uuid:=gen_random_uuid();p_barcode uuid:=gen_random_uuid();p_drink uuid:=gen_random_uuid();p_agent uuid:=gen_random_uuid();p_meal uuid:=gen_random_uuid();p_other uuid:=gen_random_uuid();
 media uuid:=gen_random_uuid();item uuid:=gen_random_uuid();outbox uuid:=gen_random_uuid();report uuid:=gen_random_uuid();
 data jsonb;n bigint;before_count bigint;
begin
 insert into auth.users(id,email,created_at,last_sign_in_at)values
  (adm,'ownadm-'||adm||'@example.invalid',now()-interval '3 days',now()),
  (person,'ownperson-'||person||'@example.invalid',now()-interval '2 days',now()),
  (other,'ownother-'||other||'@example.invalid',now()-interval '1 day',now());
 insert into public.profiles(id,handle,role)values(adm,'ownadm-'||adm,'owner'),(person,'ownperson-'||person,'user'),(other,'ownother-'||other,'user');
 insert into public.agent_tokens(user_id,name,token_hash,token_last4,mode,access_kind)values(adm,'Owner agent',repeat('a',64),'abcd','read_only','owner')returning id into token;
 insert into auth.users(id,email,created_at,last_sign_in_at)values(exadmin,'ownxadm-'||exadmin||'@example.invalid',now()-interval '3 days',now());
 insert into public.profiles(id,handle,role)values(exadmin,'ownxadm-'||exadmin,'admin');
 insert into public.agent_tokens(user_id,name,token_hash,token_last4,mode,access_kind)values(exadmin,'Exadmin owner',repeat('d',64),'exad','read_only','owner')returning id into exadmin_token;
 insert into public.agent_tokens(user_id,name,token_hash,token_last4,mode,access_kind)values(person,'Person agent',repeat('b',64),'wxyz','read_write','token')returning id into person_token;
 insert into public.agent_tokens(user_id,name,token_hash,token_last4,mode,access_kind,revoked_at)values(adm,'Revoked owner',repeat('c',64),'revd','read_only','owner',now())returning id into revoked_token;
 insert into public.posts(id,user_id,caption,status,visibility,created_at,eaten_at)values
  (p_text,person,'Text meal','ready','only_me','2020-06-15T10:00:00Z','2020-06-15T10:00:00Z'),
  (p_photo,person,'Photo meal','ready','followers','2020-06-15T10:01:00Z','2020-06-15T10:01:00Z'),
  (p_barcode,person,'Barcode meal','ready','everyone','2020-06-15T10:02:00Z','2020-06-15T10:02:00Z'),
  (p_drink,person,'Drink meal','ready','only_me','2020-06-15T10:03:00Z','2020-06-15T10:03:00Z'),
  (p_agent,person,'Agent meal','ready','only_me','2020-06-15T10:04:00Z','2020-06-15T10:04:00Z'),
  (p_meal,person,'Detailed meal','ready','only_me','2020-06-15T10:05:00Z','2020-06-15T10:05:00Z'),
  (p_other,other,'Other public meal','ready','everyone','2020-06-15T09:00:00Z','2020-06-15T09:00:00Z');
 update public.posts set agent_token_id=person_token where id=p_agent;
 insert into public.post_media(id,post_id,storage_path,position,width,height,kind)values
  (media,p_photo,person||'/'||p_photo||'/0.jpg',0,100,100,'photo'),
  (gen_random_uuid(),p_meal,person||'/'||p_meal||'/0.jpg',0,100,100,'photo');
 update public.post_photo_screens set verdict='none',source_sha256=repeat('a',64),decided_at=now() where post_id in (p_meal,p_photo);
 insert into public.post_items(id,post_id,name,portion_text,portion_grams,box,mask_path,source,gtin)values
  (item,p_meal,'Rice','100 g',100,'{"left":1,"top":2,"right":30,"bottom":40}','u/p/masks/item.png','user',null),
  (gen_random_uuid(),p_barcode,'Cereal','40 g',40,null,null,'user','0123456789012');
 insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref)values(item,100,2,20,1,1,1,10,'[]','123');
 insert into public.intake_logs(user_id,kind,amount,post_id,source)values(person,'water',250,p_drink,'sheet');
 insert into public.post_comments(post_id,author,body)values(p_meal,'user','Typed comment');
 insert into public.post_replies(post_id,user_id,body)values(p_meal,other,'Reply body');
 insert into public.post_likes(post_id,user_id)values(p_meal,other);
 insert into public.model_calls(post_id,kind,started_at,duration_ms,input_tokens,output_tokens,request_text,response_text)values(p_meal,'sam',now(),120,10,20,'req','res');
 insert into public.follows(follower_id,followee_id,status,accepted_at)values(person,other,'accepted',now());
 insert into public.meal_report_outbox(id,post_id)values(outbox,p_meal);
 insert into public.meal_reports(id,request_id,post_id,user_id,outbox_id,kind,reason,note,model_comment_id,fingerprint,snapshot)values(report,gen_random_uuid(),p_meal,person,outbox,'down','other','Typed report',gen_random_uuid(),'fixture','{"items":[]}');
 insert into public.jobs(post_id,kind,status,error,finished_at)values(p_meal,'analyze','error','worker error.',now());
 select count(*)into before_count from public.admin_content_audit;
 execute 'set local role service_role';
 data:=public.owner_mcp_overview(adm,token,'overview','2020-06-15T00:00:00Z','2020-06-16T00:00:00Z','UTC');
 if data->>'accounts_total'is null or jsonb_array_length(data->'meals_per_day')<1 then raise exception 'Overview shape wrong';end if;
 if not exists(select 1 from jsonb_array_elements(data->'meals_per_day')e where e->>'day'='2020-06-15'and e->>'total'='7'and e->'by_kind'->>'text'='2'and e->'by_kind'->>'photo'='2'and e->'by_kind'->>'barcode'='1'and e->'by_kind'->>'drink'='1'and e->'by_kind'->>'agent'='1'and e->'by_audience'->>'only_me'='4'and e->'by_audience'->>'followers'='1'and e->'by_audience'->>'everyone'='2')then raise exception 'Overview counts wrong: %',data->'meals_per_day';end if;
 data:=public.owner_mcp_list_people(adm,token,'list_people','everyone','',1,'UTC',now());
 if data->>'total'is null then raise exception 'list_people shape wrong';end if;
 data:=public.owner_mcp_get_person(adm,token,'get_person',person,12);
 if data#>>'{person,email}'is null or data->'agent_connections'is null then raise exception 'get_person shape wrong';end if;
 if data::text like '%'||repeat('b',64)||'%'then raise exception 'get_person leaked token hash';end if;
 data:=public.owner_mcp_list_meals(adm,token,'list_meals',person,null,null,null,null,1,100);
 if data->>'total'is null or jsonb_array_length(data->'meals')<1 then raise exception 'list_meals shape wrong';end if;
 data:=public.owner_mcp_get_meal(adm,token,'get_meal',p_meal);
 if jsonb_array_length(data->'items')<>1 or jsonb_array_length(data->'comments')<>1 or jsonb_array_length(data->'likes')<>1 or jsonb_array_length(data->'model_calls')<>1 then raise exception 'get_meal shape wrong';end if;
 if data::text like '%mask_path%'or data::text like '%maskUrl%'or exists(select 1 from jsonb_array_elements(data->'items')e where e?'box')then raise exception 'get_meal outline leaked';end if;
 data:=public.owner_mcp_read_photo(adm,token,'get_photo',p_photo,media);
 if data->>'storage_path'is null or data?'role' then raise exception 'read_photo shape wrong';end if;
 data:=public.owner_mcp_get_feed(adm,token,'get_feed',person,null,null,20);
 if jsonb_array_length(data->'posts')<1 then raise exception 'get_feed shape wrong';end if;
 data:=public.owner_mcp_list_errors(adm,token,'list_errors',1,now());
 if data->'errors'is null then raise exception 'list_errors shape wrong';end if;
 data:=public.owner_mcp_list_jobs(adm,token,'list_jobs',null,null,null,1,50);
 if jsonb_array_length(data->'jobs')<1 then raise exception 'list_jobs shape wrong';end if;
 data:=public.owner_mcp_list_reports(adm,token,'list_reports',p_meal,null,null,25);
 if jsonb_array_length(data)<1 then raise exception 'list_reports shape wrong';end if;
 data:=public.owner_mcp_read_audit(adm,token,'read_audit',null,null,50);
 if jsonb_array_length(data->'entries')<1 then raise exception 'read_audit shape wrong';end if;
 perform public.owner_mcp_audit(adm,token,'list_tables','tables',null,null);
 data:=public.owner_mcp_read_table(adm,token,'read_table','agent_tokens',null,'{}'::jsonb,1,100);
 if data::text like '%token_hash%'or data::text like '%'||repeat('a',64)||'%'then raise exception 'read_table leaked token hash';end if;
 if not exists(select 1 from jsonb_array_elements(data->'rows')e where e->>'id'=token::text and e->>'name'='Owner agent')then raise exception 'read_table agent_tokens row missing';end if;
 data:=public.owner_mcp_read_table(adm,token,'read_table','posts',array['id','caption'],jsonb_build_object('id',p_meal),1,100);
 if jsonb_array_length(data->'rows')<>1 or data#>>'{rows,0,caption}'is distinct from 'Detailed meal'then raise exception 'read_table filter wrong';end if;
 data:=public.owner_mcp_read_table(adm,token,'read_table','agent_tokens',array['name'],'{}'::jsonb,1,100);
 if not exists(select 1 from jsonb_array_elements(data->'rows')e where e->>'name'='Owner agent')or exists(select 1 from jsonb_array_elements(data->'rows')e where e?'id')then raise exception 'read_table omitted order key wrong';end if;
 data:=public.owner_mcp_read_table(adm,token,'read_table','share_tokens',null,'{}'::jsonb,1,100);
 if data->>'table'is distinct from 'share_tokens'then raise exception 'read_table share_tokens wrong';end if;
 execute 'reset role';
 select count(*)into n from public.admin_content_audit;
 if n<>before_count+16 then raise exception 'Expected one audit row per tool call, got %',n-before_count;end if;
 if exists(select 1 from public.admin_content_audit where actor_kind='agent'and(agent_token_id is distinct from token or actor_id is distinct from adm or tool is null or action<>'view'))then raise exception 'Agent audit columns wrong';end if;
 if(select count(*)from public.admin_content_audit where actor_kind='agent'and tool='overview'and surface='overview')<>1 then raise exception 'Overview audit wrong';end if;
 if(select count(*)from public.admin_content_audit where actor_kind='agent'and tool='get_meal'and target_id is not distinct from person)<>1 then raise exception 'get_meal audit target wrong: %', (select jsonb_agg(jsonb_build_object('tool',a.tool,'kind',a.actor_kind,'target',a.target_id,'surface',a.surface,'action',a.action)) from public.admin_content_audit a where a.tool='get_meal' or a.surface='meal');end if;
 execute 'set local role service_role';
 data:=public.admin_console_audit(adm,'',1);
 if not exists(select 1 from jsonb_array_elements(data->'entries')e where e->>'actor_kind'='agent'and e->>'tool'='overview'and e->>'token_name'='Owner agent')then raise exception 'Audit page missing agent read';end if;
 -- Person token and revoked owner token never authenticate owner tools.
 begin perform public.owner_mcp_list_people(adm,person_token,'list_people','everyone','',1,'UTC',now());raise exception 'Person token accepted';exception when insufficient_privilege then null;end;
 begin perform public.owner_mcp_list_people(adm,revoked_token,'list_people','everyone','',1,'UTC',now());raise exception 'Revoked token accepted';exception when insufficient_privilege then null;end;
 -- An admin holding an owner key is refused.
 begin perform public.owner_mcp_list_people(exadmin,exadmin_token,'list_people','everyone','',1,'UTC',now());raise exception 'Admin owner-key accepted';exception when insufficient_privilege then null;end;
 -- Refused table, secret column and page caps.
 begin perform public.owner_mcp_read_table(adm,token,'read_table','worker_lease',null,'{}'::jsonb,1,50);raise exception 'Refused table readable';exception when insufficient_privilege then null;end;
 begin perform public.owner_mcp_read_table(adm,token,'read_table','agent_tokens',array['id','token_hash'],'{}'::jsonb,1,50);raise exception 'Secret column readable';exception when insufficient_privilege then null;end;
 begin perform public.owner_mcp_read_table(adm,token,'read_table','profiles',null,'{}'::jsonb,1,101);raise exception 'Limit cap bypassed';exception when invalid_parameter_value then null;end;
 begin perform public.owner_mcp_list_meals(adm,token,'list_meals',null,null,null,null,null,1,101);raise exception 'Meal limit cap bypassed';exception when invalid_parameter_value then null;end;
 execute 'reset role';
 execute 'set local role authenticated';
 begin perform public.owner_mcp_list_people(adm,token,'list_people','everyone','',1,'UTC',now());raise exception 'Authenticated owner RPC allowed';exception when insufficient_privilege then null;end;
 execute 'reset role';
 -- A former owner (demoted to user) keeps no working owner key.
 update public.profiles set role='user'where id=adm;
 execute 'set local role service_role';
 begin perform public.owner_mcp_list_people(adm,token,'list_people','everyone','',1,'UTC',now());raise exception 'Role-removed token accepted';exception when insufficient_privilege then null;end;
 execute 'reset role';
end$test$;
rollback;
