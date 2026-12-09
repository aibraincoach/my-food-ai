do $test$
declare u uuid:=gen_random_uuid();p uuid:=gen_random_uuid();j uuid:=gen_random_uuid();i uuid:=gen_random_uuid();z uuid:=gen_random_uuid();tile uuid;tile_item uuid;tile_operation uuid:=gen_random_uuid();bad jsonb;
 e jsonb;n jsonb;q jsonb;mass numeric:=330/29.5735295625*30.7;
begin
 insert into auth.users(id)values(u);insert into public.profiles(id,handle)values(u,'quantity-'||u);
 insert into public.posts(id,user_id,status)values(p,u,'processing');
 insert into public.jobs(id,post_id,kind,status,payload)values(j,p,'recompute','running','{"post_ownership":true}');
 update public.posts set active_job_id=j where id=p;
 insert into public.post_items(id,post_id,name,portion_grams,portion_text,source)values(i,p,'Cola',330,'330 ml','model');
 insert into public.item_nutrition(post_item_id,calories,micronutrients,source_ref)values(i,10,'[]','174852');
 e:=jsonb_build_array(jsonb_build_object('id',i,'name','Cola','portion_grams',330,'portion_text','330 ml'));
 n:=jsonb_build_array(jsonb_build_object('post_item_id',i,'calories',mass*42/100,'micronutrients','[]'::jsonb,'source_ref','174852','record_description','Captured cola reference','record_data_type','SR Legacy','food_category','Soft drinks'));
 q:=jsonb_build_array(jsonb_build_object('id',i,'portion_grams',mass,'portion_text','330 ml'));
 perform public.persist_recomputed_quantities(p,j,e,n,q);
 if (select portion_grams from public.post_items where id=i)<>mass
 or (select calories from public.item_nutrition where post_item_id=i)<>mass*42/100 then raise exception 'Quantity and nutrition did not publish together';end if;
 if not exists(select 1 from public.item_nutrition where post_item_id=i and record_description='Captured cola reference' and record_data_type='SR Legacy' and food_category='Soft drinks' and source_ref='174852') then raise exception 'Shared writer lost record metadata';end if;
 -- A stale pre-resolution snapshot must not rewrite the published quantity.
 begin
  perform public.persist_recomputed_quantities(p,j,e,n,q);
  raise exception 'Stale quantity unexpectedly succeeded';
 exception when sqlstate 'PT409' then null;end;
 -- Invalid nutrition is refused during pre-validation, before quantity writes.
 e:=jsonb_set(e,'{0,portion_grams}',to_jsonb(mass));
 begin
  perform public.persist_recomputed_quantities(p,j,e,jsonb_set(n,'{0,calories}','"broken"'),
   jsonb_set(q,'{0,portion_grams}','660'));
  raise exception 'Invalid nutrition unexpectedly succeeded';
 exception when invalid_text_representation then null;end;
 if (select portion_grams from public.post_items where id=i)<>mass
 or (select calories from public.item_nutrition where post_item_id=i)<>mass*42/100 then raise exception 'Partial quantity escaped failed nutrition transaction';end if;
 -- Mixed rematch: a fully uneaten zero-gram row remains in the valid domain.
 insert into public.post_items(id,post_id,name,portion_grams,portion_text,source)values(z,p,'Hot-pot broth',0,'0 g','model');
 e:=e||jsonb_build_array(jsonb_build_object('id',z,'name','Hot-pot broth','portion_grams',0,'portion_text','0 g'));
 n:=n||jsonb_build_array(jsonb_build_object('post_item_id',z,'calories',0,'micronutrients','[]'::jsonb,'source_ref','user:shared'));
 q:=q||jsonb_build_array(jsonb_build_object('id',z,'portion_grams',0,'portion_text','0 g'));
 perform public.persist_recomputed_quantities(p,j,e,n,q);
 if (select portion_grams from public.post_items where id=z)<>0 or (select calories from public.item_nutrition where post_item_id=z)<>0 then raise exception 'Mixed zero-gram rematch was not preserved';end if;
 -- A later invalid quantity fails after the first quantity UPDATE. The RPC
 -- subtransaction must restore that first write and preserve both nutrition rows.
 begin
  perform public.persist_recomputed_quantities(p,j,e,jsonb_set(n,'{0,calories}','1'),
   jsonb_set(jsonb_set(q,'{0,portion_grams}','660'),'{1,portion_grams}','-1'));
  raise exception 'Later invalid quantity unexpectedly succeeded';
 exception when sqlstate '22023' then null;end;
 if (select portion_grams from public.post_items where id=i)<>mass
 or (select portion_grams from public.post_items where id=z)<>0
 or (select calories from public.item_nutrition where post_item_id=i)<>mass*42/100
 or (select calories from public.item_nutrition where post_item_id=z)<>0 then
  raise exception 'Partial write escaped later quantity failure';end if;
 -- Mixed dispatch keeps the original rematch nutrient validation domain.
 for bad in select value from jsonb_array_elements(jsonb_build_array(
  jsonb_set(n,'{0,calories}','-1'),jsonb_set(n,'{0,protein_g}','"NaN"'),
  jsonb_set(n,'{0,micronutrients}','{"bad":true}'),
  jsonb_set(n,'{0,micronutrients}','[{"nutrientId":1057,"value":-1}]'),
  jsonb_set(n,'{0,micronutrients}','[{"nutrientId":1057,"amount":"Infinity"}]'))) loop
  begin
   perform public.persist_recomputed_quantities(p,j,e,bad,jsonb_set(q,'{0,portion_grams}','660'));
   raise exception 'Invalid mixed nutrition was accepted';
  exception when sqlstate '22023' then null;end;
  if (select portion_grams from public.post_items where id=i)<>mass then raise exception 'Invalid mixed nutrition changed quantity';end if;
 end loop;
 begin
  perform public.persist_recomputed_quantities(p,j,e,n,jsonb_set(q,'{0,portion_grams}','100001'));
  raise exception 'Excessive mass was accepted';
 exception when sqlstate '22023' then null;end;
 -- Native-ml nutrition explicitly clears a guessed mass. A following volume
 -- edit uses the stored330ml basis; it cannot inherit the old330g denominator.
 q:=jsonb_set(q,'{0,portion_grams}','null');
 n:=jsonb_set(n,'{0,calories}','138.6');
 perform public.persist_recomputed_quantities(p,j,e,n,q);
 if (select portion_grams is not null from public.post_items where id=i)
 or (select calories from public.item_nutrition where post_item_id=i)<>138.6 then raise exception 'Native ml retained guessed mass';end if;
 e:=jsonb_set(e,'{0,portion_grams}','null');
 n:=jsonb_set(n,'{0,calories}','null');
 perform public.persist_recomputed_quantities(p,j,e,n,q);
 if (select portion_grams is not null from public.post_items where id=i)
 or (select calories is not null from public.item_nutrition where post_item_id=i) then raise exception 'Unknown density acquired mass or nutrition';end if;
 -- Tile nutrition is portion-scaled but its item is explicitly volume-only.
 tile:=public.publish_drink_operation(tile_operation,u,repeat('a',64),now(),'caffeine',330,'Cola',31,
  jsonb_build_object('portion_unit','ml','calories',mass*42/100,'source_ref','174852','micronutrients','[]'::jsonb),'UTC');
 select id into tile_item from public.current_post_items where post_id=tile;
 if (select portion_grams is not null or portion_text<>'330 ml' from public.post_items where id=tile_item) then raise exception 'Tile retained ml-as-g denominator';end if;
 if public.publish_drink_operation(tile_operation,u,repeat('a',64),now(),'caffeine',330,'Cola',31,
  jsonb_build_object('portion_unit','ml','calories',mass*42/100,'source_ref','174852','micronutrients','[]'::jsonb),'UTC')<>tile then raise exception 'Tile receipt was not idempotent';end if;
 -- A doubled volume reuses precisely twice the original portion calories;
 -- a gram edit must resolve a mass because the original mass is unknown.
 if (select calories from public.item_nutrition where post_item_id=tile_item)<>mass*42/100 then raise exception 'Tile nutrition changed';end if;
 -- The installed intake domain accepts independent caffeine with null fluid.
 perform public.sync_item_drinks(p,jsonb_build_array(jsonb_build_object('post_item_id',i,'kind','caffeine','amount',20,'ml',null,'label','Coffee cocktail')));
 if not exists(select 1 from public.intake_logs where post_id=p and post_item_id=i and kind='caffeine' and amount=20 and ml is null) then raise exception 'Known caffeine with unknown fluid was lost';end if;
 perform public.sync_item_drinks(p,jsonb_build_array(jsonb_build_object('post_item_id',i,'kind','caffeine','amount',20,'ml',200,'label','Coffee cocktail')));
 if not exists(select 1 from public.intake_logs where post_id=p and post_item_id=i and kind='caffeine' and amount=20 and ml=200) then raise exception 'Known caffeine with known fluid was lost';end if;
 -- New revision and replaced active job both defeat older worker replies.
 update public.post_items set superseded_at=now() where id=i;
 begin
  perform public.persist_recomputed_quantities(p,j,e,n,q);
  raise exception 'Superseded item unexpectedly succeeded';
 exception when sqlstate 'PT409' then null;end;
 update public.post_items set superseded_at=null where id=i;
 update public.posts set active_job_id=null where id=p;
 begin
  perform public.persist_recomputed_quantities(p,j,e,n,q);
  raise exception 'Lost job ownership unexpectedly succeeded';
 exception when sqlstate 'PT409' then null;end;
 if has_function_privilege('anon','public.persist_recomputed_quantities(uuid,uuid,jsonb,jsonb,jsonb)','execute')
 or has_function_privilege('authenticated','public.persist_recomputed_quantities(uuid,uuid,jsonb,jsonb,jsonb)','execute')
 or not has_function_privilege('service_role','public.persist_recomputed_quantities(uuid,uuid,jsonb,jsonb,jsonb)','execute') then raise exception 'Recompute writer privileges changed';end if;
end $test$;
