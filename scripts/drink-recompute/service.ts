import {createHash} from 'node:crypto';
import {decodeCacheFood} from '../../src/lib/fdc/cache';
import {scaleNutrition,nutritionBasis} from '../../src/lib/fdc/nutrients';
import {gramsFromDeclaredPortion,DECLARED_PORTION_FORMAT} from '../../src/lib/nutrition/units';
import {isDrinkItem,drinksFromItems} from '../../src/lib/intake/drinks-from-items';
import {retainedDrinkVolume} from '../../src/lib/intake/drink-volume';
type Row=Record<string,unknown>;
export type Meal={activeJob?:Row|null;missingNutrition?:boolean;post:Row;items:{item:Row;nutrition:Row;cache:Row|null}[];comments:Row[];intake:Row[]};
export type Change={id:string;grams:number;before:Row;after:Row};
export type Page={after:string|null;limit:number;selected:number;nextCursor:string|null;complete:boolean};
export type Plan={page?:Page;version:1;meals:{before:Meal;changes:Change[];drinks:Row[]}[];excluded:Record<string,number>};
const omitted=(value:unknown)=>value===undefined||typeof value==='function'||typeof value==='symbol';
export function canonical(value:unknown):string {
 if(Array.isArray(value))return '['+Array.from(value,v=>omitted(v)?'null':canonical(v)).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.entries(value)
  .filter(([,v])=>!omitted(v))
  .sort(([a],[b])=>a<b?-1:a>b?1:0)
  .map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';
 const encoded=JSON.stringify(value);
 if(encoded===undefined)throw Error('INVALID_CANONICAL_VALUE');
 return encoded;
}
export const digest=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');
const finiteNutrition=(value:unknown):boolean=>typeof value==='number'?Number.isFinite(value)
 :Array.isArray(value)?value.every(finiteNutrition)
 :value&&typeof value==='object'?Object.values(value).every(finiteNutrition):true;
export function planRecompute(meals:Meal[]):Plan{
 if(meals.length>500)throw Error('MEAL_LIMIT');
 const result:Plan={version:1,meals:[],excluded:{}};
 const skip=(why:string)=>{result.excluded[why]=(result.excluded[why]??0)+1;};
 for(const meal of meals){
  if(meal.missingNutrition||meal.post.status!=='ready'||meal.post.deleted_at!==null||meal.post.pending_items!=null||typeof meal.post.render_time_zone!=='string'||meal.comments.some(c=>c.author==='user'&&!c.reverted_at)||meal.intake.some(r=>r.source!=='item'||r.logged_at!==meal.post.eaten_at)){skip('protected_meal');continue;}
  if(meal.post.active_job_id!=null&&(!meal.activeJob||meal.activeJob.id!==meal.post.active_job_id||meal.activeJob.post_id!==meal.post.id||!['finished','failed'].includes(String(meal.activeJob.status)))){skip('protected_active_job');continue;}
  try{new Intl.DateTimeFormat('en',{timeZone:meal.post.render_time_zone as string}).format();}catch{skip('missing_zone');continue;}
  const changes:Change[]=[];
  for(const {item,nutrition,cache}of meal.items){
   const ref=nutrition.source_ref;
   if(item.source!=='model'||item.supersedes||item.gtin||item.not_eaten_grams!=null||item.not_eaten_count_text!=null||item.not_eaten_calories!=null||!/^\d+$/.test(String(ref))||nutrition.resolution&&((nutrition.resolution as Row).source!=='selected')){skip('protected_item');continue;}
   if(!isDrinkItem({name:String(item.name),food_category:nutrition.food_category as string|null,source_ref:ref as string})){skip('not_drink');continue;}
   const ml=retainedDrinkVolume(item.portion_text as string|null);
   if(ml===null||ml>5000){skip('mass_only');continue;}
   if(!cache||cache.kind!=='fdc-detail-v2'||cache.fdcId!==Number(ref)||cache.declaredPortionFormat!==DECLARED_PORTION_FORMAT){skip('missing_record');continue;}
   const food=decodeCacheFood(cache.payload);
   if(nutritionBasis(food)==='ml'){skip('native_ml_basis');continue;}
   if(food.fdcId!==Number(ref)||food.description!==nutrition.record_description||food.dataType!==nutrition.record_data_type||food.dataType==='Branded'){skip('record_identity');continue;}
   const quantity=gramsFromDeclaredPortion(ml,'ml',food.declaredPortions??[]);
   if(!quantity){skip('missing_pair');continue;}
   const n=scaleNutrition(food,quantity.grams);
   const after={...nutrition,calories:n.calories,protein_g:n.proteinG,carbs_g:n.carbsG,fat_g:n.fatG,fibre_g:n.fibreG,sugar_g:n.sugarG,sodium_mg:n.sodiumMg,micronutrients:n.micronutrients};
   if(!finiteNutrition(after))throw Error('INVALID_NUTRITION');
   // Missing supplier facts cannot erase a known stored amount, including zero.
   // Keeping the old portion total at the new grams would also be misleading.
   const scalarKeys=['calories','protein_g','carbs_g','fat_g','fibre_g','sugar_g','sodium_mg']as const;
   const losesScalar=scalarKeys.some(key=>nutrition[key]!=null&&after[key]==null);
   const microIdentity=(row:Row)=>typeof row.nutrientId==='number'?JSON.stringify([row.nutrientId,String(row.unitName??row.unit??'').trim().toUpperCase()]):null;
   const freshKnown=new Set(n.micronutrients.flatMap(value=>{if(!value||typeof value!=='object'||(value as Row).value==null)return[];const id=microIdentity(value as Row);return id===null?[]:[id];}));
   const losesMicro=Array.isArray(nutrition.micronutrients)&&nutrition.micronutrients.some(value=>value&&typeof value==='object'&&(value as Row).value!=null&&!freshKnown.has(microIdentity(value as Row)??''));
   if(losesScalar||losesMicro){skip('missing_known_nutrient');continue;}
   if(digest(after)===digest(nutrition)&&Number(item.portion_grams)===quantity.grams)continue;
   const link=meal.intake.filter(r=>r.post_item_id===item.id);
   if(link.length!==1){skip('missing_intake_link');continue;}
   changes.push({id:String(item.id),grams:quantity.grams,before:nutrition,after});
  }
  if(!changes.length)continue;
  const byId=new Map(changes.map(c=>[c.id,c]));
  const drinks=meal.intake.map(row=>{
   const change=byId.get(String(row.post_item_id));if(!change)return row;
   const original=meal.items.find(r=>r.item.id===change.id)!.item;
   const projected=drinksFromItems([{...original,...change.after,id:change.id,name:String(original.name),portion_grams:change.grams,portion_text:original.portion_text as string|null,micronutrients:change.after.micronutrients as Parameters<typeof drinksFromItems>[0][number]['micronutrients']}]);
   if(projected.length!==1)throw Error('INTAKE_MEMBERSHIP_CHANGED');
   return {...row,...projected[0]};
  });
  result.meals.push({before:meal,changes,drinks});
 }
 if(result.meals.reduce((n,m)=>n+m.changes.length,0)>100)throw Error('CHANGE_LIMIT');
 return result;
}
const literal=(value:unknown)=>"'"+JSON.stringify(value).replaceAll("'","''")+"'::jsonb";
export const snapshotExpression=(post='p')=>`jsonb_build_object('activeJob',(select to_jsonb(owned_job)from public.jobs owned_job where owned_job.id=${post}.active_job_id),'missingNutrition',exists(select 1 from public.current_post_items i left join public.item_nutrition n on n.post_item_id=i.id where i.post_id=${post}.id and n.post_item_id is null),'post',to_jsonb(${post}),'items',coalesce((select jsonb_agg(jsonb_build_object('item',to_jsonb(i),'nutrition',to_jsonb(n),'cache',c.response) order by i.id) from public.current_post_items i left join public.item_nutrition n on n.post_item_id=i.id left join public.fdc_cache c on c.query='fdc-detail-v2:'||n.source_ref where i.post_id=${post}.id),'[]'::jsonb),'comments',coalesce((select jsonb_agg(to_jsonb(c) order by c.id) from public.post_comments c where c.post_id=${post}.id),'[]'::jsonb),'intake',coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.intake_logs l where l.post_id=${post}.id),'[]'::jsonb))`;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function pageSelection(after:string|null=null,limit=500){
 if(after!==null&&!uuid.test(after)||!Number.isInteger(limit)||limit<1||limit>500)throw Error('INVALID_PAGE');
 return {after,limit};
}
export function countPageSql(after:string|null=null,limit=500):string{
 pageSelection(after,limit);
 return `begin isolation level repeatable read read only;set local statement_timeout='15s';select jsonb_build_object('readyMealCount',(select count(*) from public.posts where status='ready' and deleted_at is null),'meals',coalesce((select jsonb_agg(m order by id) from(select p.id,${snapshotExpression()} m from public.posts p where p.status='ready' and p.deleted_at is null ${after===null?'':"and p.id>'"+after+"'::uuid"} order by p.id limit ${limit})q),'[]'::jsonb));commit;`;
}
export const countSql=countPageSql();
export function pageReceipt(meals:Meal[],after:string|null=null,limit=500):Page{
 pageSelection(after,limit);
 if(!Array.isArray(meals)||meals.length>limit)throw Error('INVALID_PAGE_RESPONSE');
 let previous=after;
 for(const meal of meals){const id=meal.post.id;if(typeof id!=='string'||!uuid.test(id)||previous!==null&&id<=previous)throw Error('INVALID_PAGE_RESPONSE');previous=id;}
 return {after,limit,selected:meals.length,nextCursor:previous,complete:meals.length<limit};
}
export function summarizePages(pages:{plan:Plan;result:{phase:string;committed:boolean;planSha256:string;page?:Page}}[]){
 let cursor:string|null=null,complete=false,selected=0,meals=0,items=0;
 const excluded:Record<string,number>={};
 for(const {plan,result}of pages){
  const page=plan.page;
  if(complete||!page||!result.page||page.after!==cursor||!result.committed||result.phase!=='apply'||result.planSha256!==digest(plan)||digest(result.page)!==digest(page))throw Error('INVALID_PAGE_CHAIN');
  pageSelection(page.after,page.limit);
  if(!Number.isInteger(page.selected)||page.selected<0||page.selected>page.limit||page.complete!==(page.selected<page.limit)||page.selected===0&&page.nextCursor!==cursor||page.selected>0&&(typeof page.nextCursor!=='string'||!uuid.test(page.nextCursor)||cursor!==null&&page.nextCursor<=cursor))throw Error('INVALID_PAGE_CHAIN');
  selected+=page.selected;meals+=plan.meals.length;items+=plan.meals.reduce((n,m)=>n+m.changes.length,0);
  for(const[k,v]of Object.entries(plan.excluded))excluded[k]=(excluded[k]??0)+v;
  cursor=page.nextCursor;complete=page.complete;
 }
 return {pages:pages.length,selected,meals,items,excluded,nextCursor:cursor,complete};
}

const dayTotalsSql=(data:string)=>`with days as(select distinct p.user_id,p.render_time_zone zone,(p.eaten_at at time zone p.render_time_zone)::date as meal_day from public.posts p join jsonb_array_elements(${data})m on p.id=(m#>>'{before,post,id}')::uuid) select coalesce(jsonb_agg(jsonb_build_object('owner',d.user_id,'zone',d.zone,'day',d.meal_day,'storedNutrition',(select jsonb_object_agg(k,jsonb_build_object('knownSum',total,'unknownRows',unknowns)) from(select k,sum((to_jsonb(n)->>k)::numeric) total,count(*)filter(where to_jsonb(n)->>k is null) unknowns from public.posts p join public.current_post_items i on i.post_id=p.id join public.item_nutrition n on n.post_item_id=i.id cross join unnest(array['calories','protein_g','carbs_g','fat_g','fibre_g','sugar_g','sodium_mg']) k where p.user_id=d.user_id and p.status='ready' and p.deleted_at is null and(p.eaten_at at time zone d.zone)::date=d.meal_day group by k)q),'intake',(select jsonb_build_object('waterMl',sum(case when l.kind='water' then coalesce(l.ml,l.amount) when l.kind='caffeine' then l.ml else 0 end),'caffeineMg',sum(case when l.kind='caffeine' then l.amount else 0 end),'alcoholG',sum(case when l.kind='alcohol' then l.amount else 0 end),'unknownAmounts',count(*)filter(where l.amount is null)) from public.intake_logs l where l.user_id=d.user_id and(l.post_id is null or exists(select 1 from public.posts visible where visible.id=l.post_id and visible.deleted_at is null and visible.status='ready')) and(l.logged_at at time zone d.zone)::date=d.meal_day))), '[]'::jsonb) from days d`;

export function mutationSql(plan:Plan,restore=false):string{
 if(plan.version!==1||plan.meals.length>100)throw Error('INVALID_PLAN');
 const data=literal(plan.meals);
 const tag='$drink_'+digest(plan).slice(0,24)+'$';
 if(data.includes(tag))throw Error('SQL_DELIMITER_COLLISION');
 return `begin;set local statement_timeout='15s';set local lock_timeout='1s';
create temporary table recompute_readback(body jsonb) on commit drop;
drop table if exists pg_temp.recompute_days_before;
create temporary table recompute_days_before on commit drop as ${dayTotalsSql(data)};
do ${tag} declare m jsonb; live jsonb; expected jsonb; after_state jsonb; v_change jsonb; j uuid; pid uuid; quantities jsonb; nutrition jsonb; expected_items jsonb; begin
for m in select value from jsonb_array_elements(${data}) order by value#>>'{before,post,id}' loop
 pid:=(m#>>'{before,post,id}')::uuid;
 perform 1 from public.posts p where p.id=pid for update;
 if not found then raise exception 'POST_MISSING';end if;
 perform 1 from public.jobs where post_id=pid for update;
 if exists(select 1 from public.jobs where post_id=pid and status in('queued','running')) then raise exception 'ACTIVE_WORK';end if;
 perform 1 from public.post_items where post_id=pid for update;
 perform 1 from public.item_nutrition where post_item_id in(select id from public.current_post_items where post_id=pid) for update;
 perform 1 from public.intake_logs where post_id=pid for update;
 perform 1 from public.fdc_cache where query in(select 'fdc-detail-v2:'||(v#>>'{nutrition,source_ref}') from jsonb_array_elements(m#>'{before,items}')v) for share;
 select ${snapshotExpression()} into live from public.posts p where p.id=pid;
 after_state:=m->'before';
 for v_change in select value from jsonb_array_elements(m->'changes') loop
 after_state:=jsonb_set(after_state,'{items}',(select jsonb_agg(case when v#>>'{item,id}'=v_change->>'id' then jsonb_set(jsonb_set(v,'{item,portion_grams}',v_change->'grams'),'{nutrition}',v_change->'after') else v end order by v#>>'{item,id}') from jsonb_array_elements(after_state->'items')v));end loop;
 after_state:=jsonb_set(after_state,'{intake}',(select jsonb_agg(v || coalesce((select jsonb_object_agg(k,d->k) from jsonb_array_elements(m->'drinks') d cross join unnest(array['kind','amount','ml','label']) k where d->>'id'=v->>'id'),'{}'::jsonb) order by v->>'id') from jsonb_array_elements(after_state->'intake')v));
 expected:=${restore?"after_state":"m->'before'"};
 if live is distinct from expected then raise exception 'SNAPSHOT_CONFLICT';end if;
 select jsonb_agg(jsonb_build_object('id',v#>'{item,id}','name',v#>'{item,name}','portion_grams',v#>'{item,portion_grams}','portion_text',v#>'{item,portion_text}')) into expected_items from jsonb_array_elements(live->'items')v;
 select jsonb_agg(c->'${restore?'before':'after'}'),jsonb_agg(jsonb_build_object('id',c->'id','portion_grams',${restore?`(select v#>'{item,portion_grams}' from jsonb_array_elements(m#>'{before,items}')v where v#>>'{item,id}'=c->>'id')`:`c->'grams'`},'portion_text',(select v#>'{item,portion_text}' from jsonb_array_elements(m#>'{before,items}')v where v#>>'{item,id}'=c->>'id'))) into nutrition,quantities from jsonb_array_elements(m->'changes')c;
 insert into public.jobs(post_id,kind,status,payload)values(pid,'recompute','running','{"post_ownership":true}') returning id into j;
 update public.posts set active_job_id=j where id=pid;
 perform public.persist_recomputed_quantities(pid,j,expected_items,nutrition,quantities);
 perform public.sync_item_drinks(pid,${restore?`m#>'{before,intake}'`:`m->'drinks'`});
 update public.posts set active_job_id=(m#>>'{before,post,active_job_id}')::uuid where id=pid;
 delete from public.jobs where id=j;
 select ${snapshotExpression()} into live from public.posts p where p.id=pid;
 if live is distinct from ${restore?"m->'before'":"after_state"} then raise exception 'READBACK_MISMATCH';end if;
 insert into recompute_readback values(live);
end loop;end ${tag};
select jsonb_build_object('meals',coalesce((select jsonb_agg(body) from recompute_readback),'[]'::jsonb),'daysBefore',(select * from recompute_days_before),'daysAfter',(${dayTotalsSql(data)}));commit;`;
}
