begin;
set local statement_timeout='5s';
set local lock_timeout='1s';
do $test$
declare owner_id uuid:=gen_random_uuid(); fixture_post uuid; fixture_item uuid;
begin
 insert into auth.users(id) values(owner_id);
 insert into public.profiles(id,handle) values(owner_id,'unknown_alcohol_fixture');
 insert into public.posts(user_id,status,caption) values(owner_id,'ready','unknown alcohol fixture') returning id into fixture_post;
 insert into public.post_items(post_id,name,portion_grams,portion_text) values(fixture_post,'Rum and coke',330,'330 ml') returning id into fixture_item;
 insert into public.item_nutrition(post_item_id,food_category,micronutrients) values(fixture_item,'Liquor and cocktails','[{"nutrientId":1057,"basis":"portion","value":20,"unitName":"MG"}]');
 begin
  perform public.sync_item_drinks(fixture_post,jsonb_build_array(jsonb_build_object('post_item_id',fixture_item,'kind','alcohol','amount',null,'ml',330,'label','Rum and coke')));
 exception when check_violation or not_null_violation then
  raise exception 'Unknown item alcohol was rejected';
 end;
 if not exists(select 1 from public.intake_logs l where l.post_id=fixture_post and l.post_item_id=fixture_item and source='item' and kind='alcohol' and amount is null and ml=330) then raise exception 'Unknown alcohol was not retained';end if;
 if not exists(select 1 from public.item_nutrition n, lateral jsonb_array_elements(n.micronutrients) m where n.post_item_id=fixture_item and (m->>'nutrientId')::integer=1057 and (m->>'value')::numeric=20) then raise exception 'Measured caffeine was changed';end if;
 begin insert into public.intake_logs(user_id,kind,amount,ml)values(owner_id,'alcohol',null,330);raise exception 'Null sheet alcohol accepted';exception when check_violation or not_null_violation then null;end;
 begin insert into public.intake_logs(user_id,kind,amount,ml)values(owner_id,'water',null,330);raise exception 'Null water accepted';exception when check_violation or not_null_violation then null;end;
 begin insert into public.intake_logs(user_id,kind,amount,ml)values(owner_id,'caffeine',null,330);raise exception 'Null sheet caffeine accepted';exception when check_violation or not_null_violation then null;end;
 begin update public.intake_logs l set amount=0 where l.post_item_id=fixture_item;raise exception 'Zero alcohol accepted';exception when check_violation then null;end;
 begin update public.intake_logs l set amount=501 where l.post_item_id=fixture_item;raise exception 'Out-of-range alcohol accepted';exception when check_violation then null;end;
 update public.intake_logs l set amount=500 where l.post_item_id=fixture_item;
 update public.intake_logs l set amount=14 where l.post_item_id=fixture_item;
 if not exists(select 1 from public.intake_logs l where l.post_item_id=fixture_item and kind='alcohol' and amount=14 and ml=330)then raise exception 'Measured alcohol changed';end if;
 update public.intake_logs l set kind='caffeine',amount=null where l.post_item_id=fixture_item;
 if not exists(select 1 from public.intake_logs l where l.post_item_id=fixture_item and kind='caffeine' and amount is null)then raise exception '0088 caffeine rule lost';end if;
end $test$;
rollback;

