-- Undo 0201. Notes already written become plain English text, so the older app can still read them.
begin;
set local lock_timeout='1s';
set local statement_timeout='10s';
drop function public.persist_removal_stopped(uuid,uuid,uuid[],jsonb,jsonb);
drop function public.persist_photo_correction_with_base(uuid,uuid,uuid[],jsonb,jsonb,jsonb,jsonb);
update public.post_comments set body=case when message#>>'{values,correction}' is null then 'The photo change was saved, but the foods and amounts were not changed.'
 else 'The correction "'||(message#>>'{values,correction}')||'" was not removed. The meal is unchanged.' end,message=null where message->>'code'='removalStopped';
alter table public.post_comments drop constraint post_comment_one_content;
alter table public.post_comments add constraint post_comment_one_content check (
 (body is not null and message is null) or
 coalesce((body is null and message is not null and author='model' and jsonb_typeof(message)='object'
  and message->>'code' in ('mealSummary','editRemoved','editAdded','editRenamed','editPortion','productCorrected')
  and jsonb_typeof(message->'values')='object'),false)
);
notify pgrst,'reload schema';
commit;
