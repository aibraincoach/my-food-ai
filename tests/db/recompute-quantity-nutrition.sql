do $test$
declare u uuid:=gen_random_uuid();p uuid:=gen_random_uuid();j uuid:=gen_random_uuid();i uuid:=gen_random_uuid();
 e jsonb;n jsonb;q jsonb;mass numeric:=330/29.5735295625*30.7;
begin
 insert into auth.users(id)values(u);insert into public.profiles(id,handle)values(u,'quantity-'||u);
 insert into public.posts(id,user_id,status)values(p,u,'processing');
 insert into public.jobs(id,post_id,kind,status,payload)values(j,p,'recompute','running','{"post_ownership":true}');
 update public.posts set active_job_id=j where id=p;
 insert into public.post_items(id,post_id,name,portion_grams,portion_text,source)values(i,p,'Cola',330,'330 ml','model');
 insert into public.item_nutrition(post_item_id,calories,micronutrients,source_ref)values(i,10,'[]','174852');
 e:=jsonb_build_array(jsonb_build_object('id',i,'name','Cola','portion_grams',330,'portion_text','330 ml'));
 n:=jsonb_build_array(jsonb_build_object('post_item_id',i,'calories',mass*42/100,'micronutrients','[]'::jsonb,'source_ref','174852'));
 q:=jsonb_build_array(jsonb_build_object('id',i,'portion_grams',mass,'portion_text','330 ml'));
 perform public.persist_recomputed_quantities(p,j,e,n,q);
 if (select portion_grams from public.post_items where id=i)<>mass
 or (select calories from public.item_nutrition where post_item_id=i)<>mass*42/100 then raise exception 'Quantity and nutrition did not publish together';end if;
 -- A stale pre-resolution snapshot must not rewrite the published quantity.
 begin
  perform public.persist_recomputed_quantities(p,j,e,n,q);
  raise exception 'Stale quantity unexpectedly succeeded';
 exception when sqlstate 'PT409' then null;end;
 -- A failed nutrition cast rolls back an earlier quantity update in the RPC.
 e:=jsonb_set(e,'{0,portion_grams}',to_jsonb(mass));
 begin
  perform public.persist_recomputed_quantities(p,j,e,jsonb_set(n,'{0,calories}','"broken"'),
   jsonb_set(q,'{0,portion_grams}','660'));
  raise exception 'Invalid nutrition unexpectedly succeeded';
 exception when invalid_text_representation then null;end;
 if (select portion_grams from public.post_items where id=i)<>mass
 or (select calories from public.item_nutrition where post_item_id=i)<>mass*42/100 then raise exception 'Partial quantity escaped failed nutrition transaction';end if;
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
