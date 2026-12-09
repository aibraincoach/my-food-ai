-- Prepared facts are resolved outside this transaction. No existing writer is replaced.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
create table public.saved_copy_repair_receipts(
 post_id uuid primary key references public.posts(id) on delete cascade,
 intent jsonb not null,
 repaired_state jsonb not null
);
alter table public.saved_copy_repair_receipts enable row level security;
revoke all on public.saved_copy_repair_receipts from public,anon,authenticated;
grant all on public.saved_copy_repair_receipts to service_role;

create function public.saved_copy_repair_snapshot(p_post_id uuid,p_user_id uuid) returns jsonb
-- VOLATILE snapshots include preceding writes inside the repair transaction.
language sql volatile security definer set search_path=public,pg_temp set timezone='UTC' set statement_timeout='5s' as $$
 select state||jsonb_build_object('version',md5(state::text)) from (
 select jsonb_build_object('eaten_at',p.eaten_at,'servings',p.servings,'items',coalesce(
  jsonb_agg(to_jsonb(i)||jsonb_build_object('nutrition',to_jsonb(n)) order by i.id) filter(where i.id is not null),'[]'::jsonb))
 from public.posts p left join public.current_post_items i on i.post_id=p.id
 left join public.item_nutrition n on n.post_item_id=i.id
 where p.id=p_post_id and p.user_id=p_user_id and p.deleted_at is null
 group by p.id,p.eaten_at,p.servings
 ) captured(state)
$$;
revoke all on function public.saved_copy_repair_snapshot(uuid,uuid) from public,anon,authenticated;
grant execute on function public.saved_copy_repair_snapshot(uuid,uuid) to service_role;

create function public.repair_saved_copy(p_post_id uuid,p_user_id uuid,p_before jsonb,p_intent jsonb,p_rows jsonb) returns boolean
language plpgsql security definer set search_path=public,pg_temp set lock_timeout='1s' set statement_timeout='5s' as $$
declare meal public.posts; actual jsonb; receipt public.saved_copy_repair_receipts; row jsonb; n jsonb; drink jsonb; key text; number numeric;
begin
 if jsonb_typeof(p_before) is distinct from 'object' or jsonb_typeof(p_before->'items') is distinct from 'array'
 or jsonb_typeof(p_intent) is distinct from 'array' or jsonb_array_length(p_before->'items')>512 or jsonb_array_length(p_intent)>1
 or octet_length(p_before::text)>2097152 or octet_length(p_rows::text)>262144 or octet_length(p_intent::text)>16384 then
  raise exception 'Invalid saved-copy repair bounds' using errcode='22023';end if;
 select * into meal from public.posts where id=p_post_id for update;
 if not found or meal.user_id is distinct from p_user_id then raise exception 'Copied meal not found' using errcode='42501';end if;
 if meal.deleted_at is not null or not exists(select 1 from public.copy_post_operations where post_id=p_post_id and user_id=p_user_id and saved and not cancelled) then
  raise exception 'This copied post was removed' using errcode='PT410';end if;
 -- Do not lock the receipt: cancel holds its operation receipt before the post.
 -- The shared post lock serializes its deletion with this transaction.
 -- Fence direct nutrition writes as well as post-locked correction writers.
 perform id from public.current_post_items where post_id=p_post_id order by id for update;
 perform n.post_item_id from public.item_nutrition n join public.current_post_items i on i.id=n.post_item_id where i.post_id=p_post_id order by n.post_item_id for update of n;
 actual:=public.saved_copy_repair_snapshot(p_post_id,p_user_id);
 select * into receipt from public.saved_copy_repair_receipts where post_id=p_post_id;
 if found then
  if receipt.intent is distinct from p_intent or receipt.repaired_state is distinct from actual then
   raise exception 'Copied drink state changed after repair' using errcode='PT409';end if;
  return true; -- concurrent/lost-ack replay must not overwrite a later edit
 end if;
 -- Compare the opaque native SQL version, never JSON numbers rounded by JS.
 if actual->>'version' is distinct from p_before->>'version' then raise exception 'Copied drink state changed during resolution' using errcode='PT409';end if;
 -- A replay probe has no prepared facts and never writes. Already-applied
 -- retries return above, without needing the provider again.
 if p_rows is null or p_rows='null'::jsonb then return false;end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)<>jsonb_array_length(p_intent) then
  raise exception 'Invalid prepared drink count' using errcode='22023';end if;
 for row in select value from jsonb_array_elements(p_rows) loop
  if jsonb_typeof(row) is distinct from 'object' or not exists(select 1 from public.current_post_items where id=(row->>'post_item_id')::uuid and post_id=p_post_id and name=row->>'name')
  or not exists(select 1 from public.item_nutrition where post_item_id=(row->>'post_item_id')::uuid) then
   raise exception 'Copied drink identity changed' using errcode='PT409';end if;
  n:=row->'nutrition';drink:=row->'intake';
  if n='null'::jsonb and drink='null'::jsonb then continue;end if;
  if jsonb_typeof(n) is distinct from 'object' or jsonb_typeof(n->'micronutrients') is distinct from 'array' or jsonb_array_length(n->'micronutrients')>1000
   or jsonb_typeof(n->'source_ref') is distinct from 'string' or length(n->>'source_ref')>1000
   or jsonb_typeof(drink) is distinct from 'object' or coalesce(drink->>'kind','') not in('water','caffeine')
   or jsonb_typeof(drink->'amount') is distinct from 'number' or jsonb_typeof(drink->'ml') is distinct from 'number'
   or jsonb_typeof(drink->'label') is distinct from 'string' or length(drink->>'label') not between 1 and 100 then
   raise exception 'Invalid prepared drink' using errcode='22023';end if;
  number:=(drink->>'ml')::numeric;
  if number<>trunc(number) or number not between 1 and 5000 then raise exception 'Invalid prepared volume' using errcode='22023';end if;
  number:=(drink->>'amount')::numeric;
  if number<>trunc(number) or number<1 or (drink->>'kind'='caffeine' and number>1000) or (drink->>'kind'='water' and number<>(drink->>'ml')::numeric) then
   raise exception 'Invalid prepared amount' using errcode='22023';end if;
  foreach key in array array['calories','protein_g','carbs_g','fat_g','fibre_g','sugar_g','sodium_mg'] loop
   if not(n?key) or jsonb_typeof(n->key) not in('number','null') or (jsonb_typeof(n->key)='number' and (n->>key)::numeric<0) then
    raise exception 'Invalid prepared nutrient' using errcode='22023';end if;
  end loop;
 end loop;
 -- Sheet authority guards item changes. Remove it before updates, restore once,
 -- and expose neither the cleared authority nor partial nutrition to another reader.
 delete from public.intake_logs where post_id=p_post_id and source='sheet';
 for row in select value from jsonb_array_elements(p_rows) loop
  n:=row->'nutrition';drink:=row->'intake';
  update public.post_items set portion_text=case when drink='null'::jsonb then null else (drink->>'ml')||' ml' end,portion_grams=null
   where id=(row->>'post_item_id')::uuid and post_id=p_post_id;
  if n='null'::jsonb then
   update public.item_nutrition set micronutrients=coalesce((select jsonb_agg(value order by ordinality) from jsonb_array_elements(micronutrients) with ordinality where value->'nutrientId' is distinct from '1051'::jsonb and value->'nutrientId' is distinct from '1057'::jsonb),'[]'::jsonb)
    where post_item_id=(row->>'post_item_id')::uuid;
  else
   update public.item_nutrition stored set calories=typed.calories,protein_g=typed.protein_g,carbs_g=typed.carbs_g,fat_g=typed.fat_g,fibre_g=typed.fibre_g,sugar_g=typed.sugar_g,sodium_mg=typed.sodium_mg,
    micronutrients=typed.micronutrients,source_ref=typed.source_ref,food_category=case when n?'food_category' then typed.food_category else stored.food_category end
    from jsonb_populate_record(null::public.item_nutrition,n) typed where stored.post_item_id=(row->>'post_item_id')::uuid;
   insert into public.intake_logs(user_id,post_id,source,kind,amount,ml,label,logged_at)
    values(p_user_id,p_post_id,'sheet',drink->>'kind',(drink->>'amount')::integer,(drink->>'ml')::integer,drink->>'label',meal.eaten_at);
  end if;
 end loop;
 insert into public.saved_copy_repair_receipts(post_id,intent,repaired_state)
 values(p_post_id,p_intent,public.saved_copy_repair_snapshot(p_post_id,p_user_id));
 return true;
end $$;
revoke all on function public.repair_saved_copy(uuid,uuid,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.repair_saved_copy(uuid,uuid,jsonb,jsonb,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
