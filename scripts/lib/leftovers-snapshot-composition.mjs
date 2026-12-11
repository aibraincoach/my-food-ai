import{hiddenNameBaseFunctions,writerPlan,replaceOnce,bodyMd5}from'./hidden-name-writers.mjs';
const legacyMass="if not found or not (old.id=any(p_expected)) or (v->>'portion_grams')::numeric<0 or (v->>'not_eaten_grams')::numeric<coalesce(old.not_eaten_grams,0) or (v->>'portion_grams')::numeric+(v->>'not_eaten_grams')::numeric is distinct from old.portion_grams+coalesce(old.not_eaten_grams,0) then raise exception 'Invalid consumed difference' using errcode='22023';end if;";
const snapshotMass="if not found or not (old.id=any(p_expected)) or (v->>'leftovers_snapshot')::boolean is distinct from true or (v->>'portion_grams') is null or (v->>'not_eaten_grams') is null or (v->>'portion_grams')::numeric<0 or (v->>'not_eaten_grams')::numeric<0 or (v->>'not_eaten_grams')::numeric>2147483647 or trunc((v->>'not_eaten_grams')::numeric) is distinct from (v->>'not_eaten_grams')::numeric or (v->>'portion_grams')::numeric+(v->>'not_eaten_grams')::numeric is distinct from old.portion_grams+coalesce(old.not_eaten_grams,0) then raise exception 'Invalid consumed difference' using errcode='22023';end if;";
const legacyJob="select * into j from public.jobs where id=p_job_id and post_id=p_post_id and kind='remainder' and status='running' for update;";
const snapshotJob="select * into j from public.jobs where id=p_job_id and post_id=p_post_id and status='running' and (kind='remainder' or (kind='recompute' and payload->>'leftovers_removal'='true' and payload->>'reason'='leftovers_snapshot_removed' and payload->>'post_ownership'='true')) for update;";
const currentPins={
 'public.apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,jsonb)':'ef66090babaeebe48ea6b75449462691',
 'public.apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,text)':'205fa6806f9d0b47bc44f183eb1f8cd0',
};
/** Apply only snapshot guards to the current0125 bodies, keeping all name facts. */
export function leftoversCompositionPlan(dir){
 const base=hiddenNameBaseFunctions(dir),current=writerPlan(base).filter(row=>row.signature in currentPins);
 if(current.length!==2)throw Error('Current remainder writer inventory changed');
 return current.map(row=>{
  if(row.afterMd5!==currentPins[row.signature])throw Error('Current0125 remainder body changed');
  const changes=[[legacyMass,snapshotMass],...(row.signature.endsWith(',jsonb)')?[[legacyJob,snapshotJob]]:[])];
  const before=row.after,after=changes.reduce((body,[oldText,newText])=>replaceOnce(body,oldText,newText),before);
  return{signature:row.signature,before,after,beforeMd5:bodyMd5(before),afterMd5:bodyMd5(after),changes,
   sql:replaceOnce(base.get(row.signature.slice('public.'.length)).sql,base.get(row.signature.slice('public.'.length)).body,after)};
 });
}
