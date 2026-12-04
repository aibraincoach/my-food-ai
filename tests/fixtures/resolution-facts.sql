begin;
set local statement_timeout='5s';
do $test$ declare u uuid:=gen_random_uuid();p uuid:=gen_random_uuid();i uuid; legacy uuid:=gen_random_uuid(); facts jsonb:='{"source":"selected","name":"Rice","matcherVersion":"fdc-reference-v9","reference":"7"}';
begin
 insert into auth.users(id) values(u);
 insert into public.profiles(id,handle) values(u,'facts-'||u);
 insert into public.posts(id,user_id,status) values(p,u,'processing');
 perform public.persist_analysis_initial(p,jsonb_build_array(jsonb_build_object('name','Rice','portion_grams',100,'nutrition',jsonb_build_object('calories',130,'source_ref','7','resolution',facts))),'Rice'::text);
 select id into strict i from public.post_items where post_id=p and superseded_at is null;
 if (select resolution from public.item_nutrition where post_item_id=i) is distinct from facts then raise exception 'selected facts lost';end if;
 begin
  update public.item_nutrition set resolution='{"source":null,"name":"Rice","matcherVersion":"v9","reference":"7"}' where post_item_id=i;
  raise exception 'null source accepted';
 exception when check_violation then null;end;
 if (select open_identify_failed from public.posts where id=p) then raise exception 'old post got fallback flag';end if;
 if has_function_privilege('authenticated','public.persist_analysis_with_facts(uuid,uuid,jsonb,text,jsonb,text,text,boolean,boolean,jsonb)','execute')
 or has_function_privilege('anon','public.persist_analysis_with_facts(uuid,uuid,jsonb,text,jsonb,text,text,boolean,boolean,jsonb)','execute')
 or not has_function_privilege('service_role','public.persist_analysis_with_facts(uuid,uuid,jsonb,text,jsonb,text,text,boolean,boolean,jsonb)','execute') then raise exception 'facts wrapper ACL';end if;
 insert into public.post_items(id,post_id,name)values(legacy,p,'Legacy rice');
 insert into public.item_nutrition(post_item_id,source_ref)values(legacy,'7');
 if (select resolution from public.item_nutrition where post_item_id=legacy) is not null then raise exception 'legacy nutrition invented facts';end if;
end $test$;
rollback;
