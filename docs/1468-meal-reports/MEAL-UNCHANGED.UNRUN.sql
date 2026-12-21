-- Meal row, items, nutrition and status stay unchanged after record_meal_report; note and snapshot saved.
begin;
set local client_encoding='UTF8';
set local statement_timeout='5s';set local lock_timeout='1s';
do $test$
declare u uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); item uuid:=gen_random_uuid(); model uuid:=gen_random_uuid(); revision jsonb; report_id uuid; saved_note text:=repeat('🍷',280);
  status_before text; item_name_before text; cal_before integer; protein_before numeric; carbs_before numeric; fat_before numeric;
begin
 insert into auth.users(id)values(u);
 insert into public.profiles(id,handle,role)values(u,'unchanged-'||u,'user');
 insert into public.posts(id,user_id,status)values(p,u,'ready');
 insert into public.post_items(id,post_id,name,portion_text)values(item,p,'Synthetic rice','one serving');
 insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g)values(item,120,3,22,2);
 insert into public.post_comments(id,post_id,author,body)values(model,p,'model','{}');
 perform set_config('request.jwt.claim.sub',u::text,true);
 select status into status_before from public.posts where id=p;
 select name into item_name_before from public.post_items where id=item;
 select calories,protein_g,carbs_g,fat_g into cal_before,protein_before,carbs_before,fat_before from public.item_nutrition where post_item_id=item;
 revision:=public.feedback_revision(p);
 report_id:=public.record_meal_report(p,gen_random_uuid(),model,revision->>'fingerprint','numbers',item,'high',saved_note);
 if (select status from public.posts where id=p) is distinct from status_before then raise exception 'Post status changed'; end if;
 if (select name from public.post_items where id=item) is distinct from item_name_before then raise exception 'Item name changed'; end if;
 if (select calories from public.item_nutrition where post_item_id=item) is distinct from cal_before
  or (select protein_g from public.item_nutrition where post_item_id=item) is distinct from protein_before
  or (select carbs_g from public.item_nutrition where post_item_id=item) is distinct from carbs_before
  or (select fat_g from public.item_nutrition where post_item_id=item) is distinct from fat_before then raise exception 'Item nutrition changed'; end if;
 if (select count(*) from public.current_post_items where post_id=p)<>1 then raise exception 'Item count changed'; end if;
 if (select note from public.meal_reports where id=report_id)<>saved_note then raise exception 'Note not saved'; end if;
 if (select snapshot#>>'{items,0,protein_g}' from public.meal_reports where id=report_id) is distinct from '3'
  or (select snapshot#>>'{items,0,carbs_g}' from public.meal_reports where id=report_id) is distinct from '22'
  or (select snapshot#>>'{items,0,fat_g}' from public.meal_reports where id=report_id) is distinct from '2' then raise exception 'Snapshot missing macros'; end if;
end $test$;
rollback;