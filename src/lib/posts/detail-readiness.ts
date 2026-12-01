// Only fields that can change the rendered detail. Progress and updated_at are
// intentionally absent; their Realtime payload needs no server preflight.
export const DETAIL_READINESS_FIELDS=['status','analysis_initialized_at','fail_reason','caption','eaten_at','servings','active_job_id','needs_input','question','deleted_at']as const;
export type DetailReadinessSnapshot=Partial<Record<typeof DETAIL_READINESS_FIELDS[number],unknown>>;
export function detailReadinessSnapshot(row:Record<string,unknown>):DetailReadinessSnapshot{
 return Object.fromEntries(DETAIL_READINESS_FIELDS.map(key=>[key,row[key]??null]));
}
const value=(key:string,v:unknown)=>['analysis_initialized_at','eaten_at','deleted_at'].includes(key)&&typeof v==='string'?Date.parse(v):key==='servings'&&v!=null?Number(v):v??null;
export function detailReadinessUpdate(previous:DetailReadinessSnapshot,row:Record<string,unknown>):{snapshot:DetailReadinessSnapshot;changed:boolean}{
 const snapshot={...previous};let changed=false;
 for(const key of DETAIL_READINESS_FIELDS){if(!(key in row))continue;const next=row[key]??null;if(JSON.stringify(value(key,previous[key]))!==JSON.stringify(value(key,next)))changed=true;snapshot[key]=next;}
 return{snapshot,changed};
}
