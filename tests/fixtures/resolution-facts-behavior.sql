begin;
set local statement_timeout='5s';
do $test$ declare u uuid:=gen_random_uuid();p uuid:=gen_random_uuid();j uuid;copy uuid;facts jsonb:='{"source":"selected","name":"Rice","matcherVersion":"fdc-reference-v9","reference":"7"}';items jsonb;
begin
 insert into auth.users(id) values(u);insert into public.profiles(id,handle) values(u,'fact-behavior-'||u);
 insert into public.posts(id,user_id,status) values(p,u,'processing');
 insert into public.jobs(post_id,kind,status,payload) values(p,'analyze','running','{}') returning id into j;
 update public.posts set active_job_id=j where id=p;
 items:=jsonb_build_array(jsonb_build_object('name','Rice','portion_grams',100,'nutrition',jsonb_build_object('calories',130,'protein_g',3,'carbs_g',28,'fat_g',0,'source_ref','7','resolution',facts)));
 perform public.persist_analysis_with_facts(p,j,items,'Rice',null,'muse-spark-1.3','meta',false,true,null);
 if not (select open_identify_failed from public.posts where id=p) then raise exception 'fallback flag lost';end if;
 perform public.persist_analysis_with_facts(p,j,items,'Rice',null,'muse-spark-1.3','meta',false,false,null);
 if not (select open_identify_failed from public.posts where id=p) then raise exception 'retry overwrote fact';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
 update public.posts set status='ready' where id=p;
 copy:=public.copy_owned_post(p,now());
 if not exists(select 1 from public.item_nutrition n join public.current_post_items i on i.id=n.post_item_id where i.post_id=copy and n.resolution=facts||'{"source":"copied"}'::jsonb) then raise exception 'copy facts lost';end if;
 if (select open_identify_failed from public.posts where id=copy) then raise exception 'copy invented identify failure';end if;
 begin
  perform public.persist_analysis_with_facts(p,gen_random_uuid(),items,'Rice',null,'muse-spark-1.3','meta',false,true,null);
  raise exception 'stale writer accepted';
 exception when sqlstate 'PT409' then null;end;
end $test$;
rollback;
