import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {decodeCacheFood} from '../../../src/lib/fdc/cache';
import {scaleNutrition,nutritionBasis} from '../../../src/lib/fdc/nutrients';
import {checkRecord} from '../../../src/lib/fdc/record-kind';
import type {StoredNutrient} from '../../../src/lib/nutrition/totals';
import {drinksFromItems,isDrinkItem} from '../../../src/lib/intake/drinks-from-items';
type Row=Record<string,unknown>;
export type Item={item:Row;nutrition:Row|null};
export type Post={post:Row;items:Item[];comments:Row[];intake:Row[];jobs:Row[];saved:Row[]};
export type Snapshot={posts:Post[];saved:Row[];cache:{query:string;response:Row}[];counts:{posts:number;saved:number}};
export type Assessment={flags:{entity:string;item:string;rule:string}[];unknown:string[]};
export type Repair={before:Post;after:Post;refreshSaved:boolean;references:{query:string;response:Row}[]};
export const MODEL_CALL_CAP=100;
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
export const digest=(v:unknown)=>createHash('sha256').update(canonical(v)).digest('hex');
const literal=(v:unknown)=>"'"+JSON.stringify(v).replaceAll("'","''")+"'::jsonb";
export const postSnapshot=(p='p')=>`jsonb_build_object('post',to_jsonb(${p}),'items',coalesce((select jsonb_agg(jsonb_build_object('item',to_jsonb(i),'nutrition',to_jsonb(n)) order by i.created_at,i.id) from public.current_post_items i left join public.item_nutrition n on n.post_item_id=i.id where i.post_id=${p}.id),'[]'),'comments',coalesce((select jsonb_agg(to_jsonb(c) order by c.id) from public.post_comments c where c.post_id=${p}.id),'[]'),'intake',coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.intake_logs l where l.post_id=${p}.id),'[]'),'jobs',coalesce((select jsonb_agg(to_jsonb(j) order by j.id) from public.jobs j where j.post_id=${p}.id),'[]'),'saved',coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from public.saved_meals s where s.source_post_id=${p}.id and s.user_id=${p}.user_id),'[]'))`;
export const snapshotSql=`begin isolation level repeatable read read only;set local statement_timeout='10s';set local lock_timeout='1s';
with counts as(select (select count(*) from public.posts where status='ready' and deleted_at is null) posts,(select count(*) from public.saved_meals) saved),
 posts as materialized(select ${postSnapshot()} row from public.posts p,counts c where p.status='ready' and p.deleted_at is null and c.posts+c.saved<=2000),
 saved as materialized(select to_jsonb(s) row from public.saved_meals s,counts c where c.posts+c.saved<=2000),
 refs as(select distinct n->>'source_ref' ref from (select r->'nutrition' n from posts p cross join lateral jsonb_array_elements(p.row->'items')r union all select r->'nutrition' from saved s cross join lateral jsonb_array_elements(case when jsonb_typeof(s.row->'items')='array' then s.row->'items' else '[]' end)r)q)
select jsonb_build_object('counts',(select to_jsonb(c) from counts c),'posts',coalesce((select jsonb_agg(row order by row#>>'{post,id}') from posts),'[]'),'saved',coalesce((select jsonb_agg(row order by row->>'id') from saved),'[]'),'cache',coalesce((select jsonb_agg(jsonb_build_object('query',c.query,'response',c.response) order by c.query) from public.fdc_cache c where c.query in(select 'fdc-detail-v2:'||ref from refs where ref~'^[1-9][0-9]*$')),'[]'));commit;`;
const ruleSource=readFileSync(new URL('../14-rule-failures.sql',import.meta.url),'utf8');
const start=ruleSource.indexOf('), needed_ids as materialized (');
const end=ruleSource.indexOf(', failing as (');
if(start<0||end<start)throw Error('NUMBER_RULE_SOURCE_CHANGED');
const rules=ruleSource.slice(start+1,end).replace('from public.fdc_cache c',"from jsonb_to_recordset((select body->'cache' from payload)) c(query text,response jsonb)");
const numeric=(expr:string)=>`case when jsonb_typeof(${expr}) in('number','string') and ${expr}#>>'{}' ~ '^\\s*-?[0-9]+([.][0-9]+)?\\s*$' then (${expr}#>>'{}')::numeric end`;
/** Keep the existing SQL predicates intact: PostgreSQL, not JS truthiness, judges NULL. */
export function assessmentSql(snapshot:Snapshot):string{
 return `with payload as(select ${literal(snapshot)} body), entities as(
 select 'meal:'||(p#>>'{post,id}') entity,p->'items' foods,false malformed from payload cross join lateral jsonb_array_elements(body->'posts')p
 union all select 'saved:'||(s->>'id'),case when jsonb_typeof(s->'items')='array' then s->'items' else '[]' end,jsonb_typeof(s->'items') is distinct from 'array' from payload cross join lateral jsonb_array_elements(body->'saved')s),
 raw as(select entity,ordinality::text position,case when entity like 'meal:%' then f->'item' else f end i,case when entity like 'meal:%' then f->'nutrition' else f->'nutrition' end n from entities cross join lateral jsonb_array_elements(foods)with ordinality x(f,ordinality)),
 items as(select entity post_id,coalesce(i->>'id',position) item_id,i->>'name' name,${numeric("i->'portion_grams'")} portion_grams,i->>'portion_text' portion_text,coalesce(jsonb_typeof(n)='object',false) has_row,${['calories','protein_g','carbs_g','fat_g','fibre_g','sugar_g','sodium_mg'].map(k=>`${numeric("n->'"+k+"'")} ${k}`).join(',')},n->>'source_ref' source_ref,n->>'food_category' food_category,case when jsonb_typeof(n->'micronutrients')='array' then n->'micronutrients' else '[]' end micro,
 jsonb_typeof(i) is distinct from 'object' or exists(select 1 from unnest(array['calories','protein_g','carbs_g','fat_g']) k where n->k is not null and n->k<>'null'::jsonb and (${numeric('n->k')}) is null) or(i->'portion_grams' is not null and i->'portion_grams'<>'null'::jsonb and (${numeric("i->'portion_grams'")}) is null) unreadable from raw)
 ${rules}, all_flags as(select post_id,item_id,rule from flags union all select post_id,item_id,'x' from items where unreadable union all select entity,'','x' from entities where malformed)
 select jsonb_build_object('flags',coalesce((select jsonb_agg(jsonb_build_object('entity',post_id,'item',item_id,'rule',rule) order by post_id,item_id,rule) from all_flags),'[]'),'unknown',coalesce((select jsonb_agg(entity order by entity) from(select entity from entities where jsonb_array_length(foods)=0 union select post_id from g1_unknown)q),'[]'));`;
}
function savedItems(post:Post){return post.items.map(r=>({name:r.item.name,portion_grams:r.item.portion_grams,portion_text:r.item.portion_text,nutrition:r.nutrition?Object.fromEntries(Object.entries(r.nutrition).filter(([k])=>k!=='post_item_id')):null}));}
function savedDrinks(post:Post){return post.intake.map(r=>({kind:r.kind,amount:r.amount,ml:r.ml,label:r.label,source:r.source,item_name:post.items.find(i=>i.item.id===r.post_item_id)?.item.name??null}));}
/** A missing fresh value is not authority to erase a known stored value. */
export function mergeMicronutrients(old:StoredNutrient[],fresh:StoredNutrient[]):StoredNutrient[]|null{
 if(fresh.some(n=>n.value===null&&old.some(prior=>prior.nutrientId===n.nutrientId&&prior.value!==null)))return null;
 return [...fresh,...old.filter(prior=>!fresh.some(n=>n.nutrientId===prior.nutrientId))];
}
export function buildRepairs(snapshot:Snapshot,assessment:Assessment):Repair[]{
 if(snapshot.counts.posts+snapshot.counts.saved>2000)throw Error('POPULATION_LIMIT');
 const repairs:Repair[]=[];
 for(const before of snapshot.posts){
  const key='meal:'+before.post.id,flags=assessment.flags.filter(f=>f.entity===key);
  if(!flags.length||flags.some(f=>!['a2','b','d','f'].includes(f.rule))||assessment.unknown.includes(key))continue;
  if(before.post.status!=='ready'||before.post.deleted_at!==null||before.post.active_job_id!==null||before.jobs.some(j=>['queued','running'].includes(String(j.status)))||before.comments.some(c=>c.author==='user'&&!c.reverted_at)||before.intake.some(r=>r.source!=='item'||r.logged_at!==before.post.eaten_at))continue;
  const after=structuredClone(before);let changed=false,refused=false;
  for(const id of new Set(flags.map(f=>f.item))){
   const row=after.items.find(r=>r.item.id===id);if(!row?.nutrition){refused=true;break;}
   const i=row.item,n=row.nutrition,ref=n.source_ref;
   if(i.source!=='model'||i.supersedes||i.gtin||i.not_eaten_grams!=null||i.not_eaten_calories!=null||i.not_eaten_count_text!=null||typeof i.portion_grams!=='number'||!Number.isFinite(i.portion_grams)||i.portion_grams<=0||!/^\d+$/.test(String(ref))||n.resolution&&(n.resolution as Row).source!=='selected'){refused=true;break;}
   const cache=snapshot.cache.find(c=>c.query==='fdc-detail-v2:'+ref)?.response;
   if(cache?.kind!=='fdc-detail-v2'||cache.fdcId!==Number(ref)){refused=true;break;}
   let food:ReturnType<typeof decodeCacheFood>;
   try{food=decodeCacheFood(cache.payload);}catch{refused=true;break;}
   if(food.fdcId!==Number(ref)||food.description!==n.record_description||food.dataType!==n.record_data_type||food.dataType==='Branded'||nutritionBasis(food)!=='g'){refused=true;break;}
   const check=checkRecord(String(i.name),{description:food.description,category:food.foodCategory});
   if(check.strong.length||check.weak.length>1){refused=true;break;}
   const scaled=scaleNutrition(food,i.portion_grams);
   const keep=(value:number|null,key:string)=>value??n[key];
   const validMicro=(v:unknown):v is StoredNutrient & {nutrientId:number}=>!!v&&typeof v==='object'&&typeof (v as Row).nutrientId==='number'&&(v as Row).basis==='portion'&&((v as Row).value===null||typeof (v as Row).value==='number'&&Number.isFinite((v as Row).value));
   if(!Array.isArray(n.micronutrients)||!n.micronutrients.every(validMicro)||!scaled.micronutrients.every(validMicro)||n.micronutrients.some(v=>v.userEntered)){refused=true;break;}
   const oldMicro=n.micronutrients.filter(validMicro);
   const freshMicro=scaled.micronutrients.filter(validMicro);
   const micro=mergeMicronutrients(oldMicro,freshMicro);
   if(micro===null){refused=true;break;}
   row.nutrition={...n,calories:keep(scaled.calories,'calories'),protein_g:keep(scaled.proteinG,'protein_g'),carbs_g:keep(scaled.carbsG,'carbs_g'),fat_g:keep(scaled.fatG,'fat_g'),fibre_g:keep(scaled.fibreG,'fibre_g'),sugar_g:keep(scaled.sugarG,'sugar_g'),sodium_mg:keep(scaled.sodiumMg,'sodium_mg'),micronutrients:micro};
   if(isDrinkItem({name:String(i.name),food_category:n.food_category as string|null,source_ref:String(ref)})){
    const link=after.intake.find(r=>r.post_item_id===id);
    const rows=drinksFromItems([{...i,...row.nutrition,id,name:String(i.name),portion_grams:i.portion_grams,portion_text:i.portion_text as string|null,micronutrients:micro}]);
    if(!link||rows.length!==1){refused=true;break;}
    for(const k of ['kind','amount','ml','label']as const)link[k]=rows[0][k];
   }
   changed=changed||digest(n)!==digest(row.nutrition);
  }
  if(refused||!changed)continue;
  // Only the identical current snapshot may follow its source. Distinct saved
  // history never gains source authority merely because it has a source id.
  const refreshSaved=before.saved.length>0&&before.saved.every(s=>s.user_id===before.post.user_id&&digest(s.items)===digest(savedItems(before))&&digest(s.drinks)===digest(savedDrinks(before)));
  if(refreshSaved)for(const s of after.saved){s.items=savedItems(after);s.drinks=savedDrinks(after);}
  repairs.push({before,after,refreshSaved,references:snapshot.cache.filter(c=>after.items.some(r=>r.nutrition&&c.query==='fdc-detail-v2:'+r.nutrition.source_ref)).sort((a,b)=>a.query<b.query?-1:a.query>b.query?1:0)});
 }
 if(repairs.length>100)throw Error('REPAIR_LIMIT');return repairs;
}
export function projectedSnapshot(snapshot:Snapshot,repairs:Repair[]):Snapshot{
 const result=structuredClone(snapshot);
 for(const repair of repairs){result.posts[result.posts.findIndex(p=>p.post.id===repair.before.post.id)]=repair.after;for(const saved of repair.after.saved){const index=result.saved.findIndex(s=>s.id===saved.id);if(index>=0)result.saved[index]=saved;}}
 return result;
}
export function report(snapshot:Snapshot,before:Assessment,after:Assessment,fixed:string[]=[]){
 const keys=[...snapshot.posts.map(p=>'meal:'+p.post.id),...snapshot.saved.map(s=>'saved:'+s.id)];
 const failed=new Set(before.flags.map(f=>f.entity)),remaining=new Set(after.flags.map(f=>f.entity)),unknown=new Set([...before.unknown,...after.unknown,...[...remaining]]);
 return {checked:keys.length,failed:failed.size,fixed:[...new Set(fixed)].filter(k=>failed.has(k)&&!remaining.has(k)&&!after.unknown.includes(k)).length,cannotTell:keys.filter(k=>unknown.has(k)).length,modelCalls:0,modelCallCap:MODEL_CALL_CAP,byKind:Object.fromEntries(['meal','saved'].map(kind=>[kind,{checked:keys.filter(k=>k.startsWith(kind+':')).length,failed:[...failed].filter(k=>k.startsWith(kind+':')).length}]))};
}
export function mutationSql(repairs:Repair[],restore=false):string{
 if(repairs.length>100)throw Error('REPAIR_LIMIT');const data=literal(repairs),tag='$numbers_'+digest(repairs).slice(0,24)+'$';if(data.includes(tag))throw Error('SQL_DELIMITER');
 return `begin;set local statement_timeout='10s';set local lock_timeout='1s';create temporary table number_readback(body jsonb)on commit drop;
 do ${tag} declare r jsonb; expected jsonb; target jsonb; live jsonb; item jsonb; pid uuid; job uuid; begin
 for r in select value from jsonb_array_elements(${data})order by value#>>'{before,post,id}' loop
 expected:=r->'${restore?'after':'before'}';target:=r->'${restore?'before':'after'}';pid:=(expected#>>'{post,id}')::uuid;
 perform 1 from public.posts where id=pid for update;if not found then raise exception 'POST_MISSING';end if;
 perform 1 from public.jobs where post_id=pid for update;
 if exists(select 1 from public.jobs where post_id=pid and status in('queued','running'))then raise exception 'ACTIVE_WORK';end if;
 perform 1 from public.post_items where post_id=pid for update;perform 1 from public.item_nutrition where post_item_id in(select id from public.current_post_items where post_id=pid)for update;
 perform 1 from public.intake_logs where post_id=pid for update;perform 1 from public.saved_meals where source_post_id=pid for update;
 perform 1 from public.fdc_cache c where c.query in(select v->>'query' from jsonb_array_elements(r->'references')v)for share;
 if(select coalesce(jsonb_agg(jsonb_build_object('query',c.query,'response',c.response)order by c.query),'[]')from public.fdc_cache c where c.query in(select v->>'query' from jsonb_array_elements(r->'references')v))is distinct from r->'references' then raise exception 'CACHE_CONFLICT';end if;
 select ${postSnapshot()} into live from public.posts p where p.id=pid;
 if live is distinct from expected then raise exception 'SNAPSHOT_CONFLICT';end if;
 for item in select t from jsonb_array_elements(target->'items')t where not exists(select 1 from jsonb_array_elements(expected->'items')e where e#>>'{item,id}'=t#>>'{item,id}' and e->'nutrition'=t->'nutrition')loop
 perform public.write_item_nutrition((item#>>'{item,id}')::uuid,item->'nutrition');end loop;
 perform public.sync_item_drinks(pid,target->'intake');
 if(r->>'refreshSaved')::boolean then
 insert into public.jobs(post_id,kind,status,payload)values(pid,'recompute','running','{"operator":"number_recheck"}')returning id into job;
 perform public.refresh_operator_saved_meal(pid,job);delete from public.jobs where id=job;end if;
 select ${postSnapshot()} into live from public.posts p where p.id=pid;
 if live is distinct from target then raise exception 'READBACK_MISMATCH';end if;
 insert into number_readback values(live);
 end loop;end ${tag};select coalesce(jsonb_agg(body),'[]')from number_readback;commit;`;
}
