-- #2045: owner wrong-number reports on meals without a model analysis comment (barcode, label, tile drink, Log again).
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';

alter table public.meal_reports alter column model_comment_id drop not null;

create or replace function public.record_meal_report(p_post_id uuid,p_request_id uuid,p_model_comment_id uuid,p_fingerprint text,
 p_kind text,p_target_item_id uuid,p_reason text,p_note text) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare r jsonb; shown jsonb; out_id uuid; report_id uuid; previous public.meal_reports;
begin
 perform 1 from public.posts where id=p_post_id and user_id=auth.uid() and deleted_at is null and status='ready' for update;
 if not found then raise exception 'Meal unavailable' using errcode='42501';end if;
 if p_request_id is null or p_fingerprint is null or p_kind is null or p_reason is null or p_note is null or char_length(p_note)>280
 or not ((p_kind='numbers' and p_reason in ('high','low','wrong_food','other')) or
 (p_kind='down' and p_target_item_id is null and p_reason in ('too_slow','wrong_food','wrong_numbers','confusing','other','none'))) then
 raise exception 'Invalid report' using errcode='22023';end if;
 if p_kind='down' and p_model_comment_id is null then raise exception 'Invalid report' using errcode='22023';end if;
 select * into previous from public.meal_reports where user_id=auth.uid() and request_id=p_request_id;
 if found then
  if previous.post_id is distinct from p_post_id or previous.model_comment_id is distinct from p_model_comment_id or previous.fingerprint is distinct from p_fingerprint
   or previous.kind is distinct from p_kind or previous.target_item_id is distinct from p_target_item_id or previous.reason is distinct from p_reason or previous.note is distinct from p_note then
   raise exception 'Request reused' using errcode='22023';end if;
  return previous.id;
 end if;
 r:=public.feedback_revision(p_post_id);
 if r->>'modelCommentId' is distinct from p_model_comment_id::text or r->>'fingerprint' is distinct from p_fingerprint then
 raise exception 'Meal changed' using errcode='PT409';end if;
 if p_target_item_id is not null and not exists(select 1 from public.current_post_items where post_id=p_post_id and id=p_target_item_id) then
 raise exception 'Invalid target' using errcode='22023';end if;
 select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'portion',i.portion_text,
 'portion_grams',i.portion_grams,'count_text',i.count_text,'not_eaten_grams',i.not_eaten_grams,'not_eaten_calories',i.not_eaten_calories,'not_eaten_count_text',i.not_eaten_count_text,
 'food_record',public.meal_report_food_identity(n.source_ref,auth.uid()),
 'calories',n.calories,'protein_g',n.protein_g,'carbs_g',n.carbs_g,'fat_g',n.fat_g) order by i.id),'[]'::jsonb),
 'total',jsonb_build_object('calories',sum(n.calories),'protein_g',sum(n.protein_g),'carbs_g',sum(n.carbs_g),'fat_g',sum(n.fat_g)),
 'missing',jsonb_build_object('calories',count(*) filter(where n.calories is null),'protein_g',count(*) filter(where n.protein_g is null),'carbs_g',count(*) filter(where n.carbs_g is null),'fat_g',count(*) filter(where n.fat_g is null)),
 'nutrition_basis','consumed_portion','analysis_duration_ms',null,'free_queue',null) into shown
 from public.current_post_items i left join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p_post_id;
 select id into out_id from public.meal_report_outbox where post_id=p_post_id and state in ('pending','not_configured','definitely_not_accepted') and attempts<3 order by created_at,id limit 1 for update;
 if out_id is null then
  insert into public.meal_report_outbox(post_id) values(p_post_id) returning id into out_id;
  insert into public.jobs(post_id,kind,payload) values(null,'report_mail',jsonb_build_object('outboxId',out_id));
 end if;
 insert into public.meal_reports(request_id,post_id,user_id,outbox_id,kind,target_item_id,reason,note,model_comment_id,fingerprint,snapshot)
 values(p_request_id,p_post_id,auth.uid(),out_id,p_kind,p_target_item_id,p_reason,p_note,p_model_comment_id,p_fingerprint,shown) returning id into report_id;
 if p_kind='down' then
  insert into public.post_feedback(post_id,user_id,verdict,model_comment_id,item_fingerprint) values(p_post_id,auth.uid(),'down',p_model_comment_id,p_fingerprint)
  on conflict(post_id,user_id) do update set verdict=excluded.verdict,model_comment_id=excluded.model_comment_id,item_fingerprint=excluded.item_fingerprint;
 end if;
 return report_id;
end $$;

notify pgrst,'reload schema';
commit;