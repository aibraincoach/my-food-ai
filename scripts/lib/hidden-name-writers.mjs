import fs from 'node:fs';
import path from 'node:path';
import{migrationOrder}from'./migration-order.mjs';
import{createHash}from'node:crypto';
import{effectiveFunctions,nutritionWriters}from'../../tests/fixtures/sql-functions.mjs';
// 0125 is immutable history: later writer replacements are not its input.
export function hiddenNameBaseFunctions(dir,read=file=>fs.readFileSync(file,'utf8')){
 const order=migrationOrder(fs.readdirSync(dir)),index=order.indexOf('0125_hidden_japanese_retrieval_name.sql');
 if(index<0)throw Error('Missing0125 history boundary');
 const before=new Set(order.slice(0,index));
 return effectiveFunctions(dir,file=>before.has(path.basename(file))?read(file):'');
}
export const bodyMd5=text=>createHash('md5').update(text).digest('hex');
export function replaceOnce(body,oldText,newText){if(body.split(oldText).length!==2)throw Error('Writer fragment changed: '+oldText);return body.replace(oldText,newText);}
function inherited(payload,name){return `case when (${payload})?'name_ja' then public.read_item_name_ja((${payload})->'name_ja') when record_source.post_item_id is not null and exists(select 1 from public.post_items lineage where lineage.id=record_source.post_item_id and lineage.name=${name}) then record_source.name_ja else null end`;}
export function writerPlan(functions){
 const writers=nutritionWriters(functions);if(writers.length!==16)throw Error('Nutrition writer inventory changed');
 return writers.map(f=>{
  const changes=[['record_description,record_data_type,resolution)','record_description,record_data_type,resolution,name_ja)']];
  let value,hidden;
  if(['write_item_nutrition','create_food_post','correct_barcode_item','edit_post_item_with_nutrition'].includes(f.name)){
   value="nullif(p_nutrition->'resolution','null'::jsonb)";
   hidden="public.read_item_name_ja(p_nutrition->'name_ja')";
   if(f.name==='edit_post_item_with_nutrition')hidden=`case when p_nutrition?'name_ja' then ${hidden} when p_action='portion' then(select n.name_ja from public.item_nutrition n join public.post_items old on old.id=n.post_item_id join public.post_items fresh on fresh.id=v_new and fresh.name=old.name where old.id=p_item_id)else null end`;
  }else if(f.name==='persist_analysis_initial'){
   value="nullif(v_item#>'{nutrition,resolution}','null'::jsonb)";hidden="public.read_item_name_ja(v_item#>'{nutrition,name_ja}')";
  }else if(f.name==='copy_owned_post'){
   value="v_row.resolution || jsonb_build_object('source','copied')";hidden='v_row.name_ja';
  }else if(f.name==='copy_owned_saved_meal'){
   value="nullif(v_n->'resolution','null'::jsonb) || jsonb_build_object('source','copied')";hidden="public.read_item_name_ja(v_n->'name_ja')";
  }else if(['apply_post_remainder','persist_removed_rebuild'].includes(f.name)){
   value="coalesce(nullif(n->'resolution','null'::jsonb),record_source.resolution)";hidden=inherited('n',f.name==='apply_post_remainder'?'old.name':"row->>'name'");
  }else if(['persist_correction','persist_photo_correction'].includes(f.name)){
   value="coalesce(nullif(row#>'{nutrition,resolution}','null'::jsonb),record_source.resolution)";hidden=inherited("row->'nutrition'","row->>'name'");
  }else throw Error('Unclassified nutrition writer '+f.key);
  changes.push([value,value+', '+hidden]);
  if(f.name==='write_item_nutrition')changes.push(['resolution=excluded.resolution;','resolution=excluded.resolution,name_ja=excluded.name_ja;']);
  let after=f.body;for(const[before,next]of changes)after=replaceOnce(after,before,next);
  return{signature:'public.'+f.key,file:f.file,beforeMd5:bodyMd5(f.body),afterMd5:bodyMd5(after),changes,before:f.body,after};
 });
}
export function repairCopyPlan(functions){
 const f=functions.get('repair_saved_copy(uuid,uuid,jsonb,jsonb,jsonb)');if(!f)throw Error('Missing saved-copy writer');
 const before="food_category=case when n?'food_category' then typed.food_category else stored.food_category end";
 const after=before+",name_ja=case when n?'name_ja' then public.read_item_name_ja(n->'name_ja') else stored.name_ja end";
 return{signature:'public.'+f.key,file:f.file,beforeMd5:bodyMd5(f.body),afterMd5:bodyMd5(replaceOnce(f.body,before,after)),changes:[[before,after]],before:f.body,after:replaceOnce(f.body,before,after)};
}
/** Keep legacy EN/NULL saved JSON byte shapes while retaining nonnull keys. */
export function savedSerializationPlan(functions){
 const f=functions.get('save_meal_from_post(uuid,text)');if(!f)throw Error('Missing saved serializer');
 const before="to_jsonb(n)-'post_item_id'",after="case when n.name_ja is null then to_jsonb(n)-'post_item_id'-'name_ja' else to_jsonb(n)-'post_item_id' end";
 return{signature:'public.'+f.key,file:f.file,beforeMd5:bodyMd5(f.body),afterMd5:bodyMd5(replaceOnce(f.body,before,after)),changes:[[before,after]],before:f.body,after:replaceOnce(f.body,before,after)};
}
/** Exact current JS Script union; SQL uses explicit codepoint ranges under C. */
export function japaneseScriptPattern(){const ranges=[];let start=null,last=null;const re=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;for(let cp=0;cp<=0x10ffff;cp++){if(re.test(String.fromCodePoint(cp))){if(start===null)start=cp;last=cp;}else if(start!==null){ranges.push([start,last]);start=last=null;}}if(start!==null)ranges.push([start,last]);const escape=cp=>cp<=0xffff?'\\'+cp.toString(16).padStart(4,'0'):'\\+'+cp.toString(16).padStart(6,'0');return '['+ranges.map(([a,b])=>escape(a)+(a===b?'':'-'+escape(b))).join('')+']';}
export function hiddenNameMigration(plan){
 const whitespace='\\0009\\000a\\000b\\000c\\000d\\0020\\00a0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200a\\2028\\2029\\202f\\205f\\3000\\feff';
 const tuples=plan.map(p=>`('${p.signature}','${p.beforeMd5}','${p.afterMd5}','${JSON.stringify(p.changes).replaceAll("'","''")}'::jsonb)`).join(',\n');
 return `-- Hidden retrieval fact only; no backfill, display copy or nutrition authority change.
-- Generated from effective main writers by scripts/build-hidden-name-migration.mjs.
-- JS Unicode Script table ${process.versions.unicode}; UTF16 length/trim match the app contract.
begin;set local lock_timeout='1s';set local statement_timeout='5s';
create function public.read_item_name_ja(p_value jsonb)returns text language sql immutable strict parallel safe set search_path=pg_catalog,pg_temp as $name$
 with value as(select case when jsonb_typeof(p_value)='string' then btrim(p_value#>>'{}',U&'${whitespace}')end s)
 select case when s is null or octet_length(s)>640 then null when char_length(s)+(select count(*)from regexp_split_to_table(s,'')c where octet_length(c)>3)between 1 and 160 and(s collate "C")~U&'${japaneseScriptPattern()}' then s else null end from value
$name$;
revoke all on function public.read_item_name_ja(jsonb)from public,anon,authenticated,service_role;
grant execute on function public.read_item_name_ja(jsonb)to authenticated,service_role;
alter table public.item_nutrition add column name_ja text;
alter table public.item_nutrition add constraint item_nutrition_name_ja_check check(name_ja is null or name_ja is not distinct from public.read_item_name_ja(to_jsonb(name_ja)));
comment on column public.item_nutrition.name_ja is 'Hidden Japanese retrieval key; never displayed; independent of resolution availability.';
do $patch$declare pin record;pair jsonb;definition text;original text;patched text;begin
 for pin in select *from(values
${tuples}
 )v(signature,before_md5,after_md5,changes)loop
  select prosrc into original from pg_proc where oid=to_regprocedure(pin.signature);
  if md5(original)is distinct from pin.before_md5 then raise exception '0125 nutrition writer changed: %',pin.signature using errcode='22023';end if;
  patched:=original;
  for pair in select value from jsonb_array_elements(pin.changes)loop
   if(length(patched)-length(replace(patched,pair->>0,'')))/length(pair->>0)<>1 then raise exception '0125 fragment changed: %',pin.signature using errcode='22023';end if;
   patched:=replace(patched,pair->>0,pair->>1);
  end loop;
  if md5(patched)is distinct from pin.after_md5 then raise exception '0125 patched body changed: %',pin.signature using errcode='22023';end if;
  definition:=pg_get_functiondef(to_regprocedure(pin.signature));
  if position(original in definition)=0 then raise exception '0125 definition mismatch: %',pin.signature using errcode='22023';end if;
  execute replace(definition,original,patched);
  if(select md5(prosrc)from pg_proc where oid=to_regprocedure(pin.signature))is distinct from pin.after_md5 then raise exception '0125 writer publication mismatch: %',pin.signature using errcode='22023';end if;
 end loop;
end $patch$;
commit;
`;
}
