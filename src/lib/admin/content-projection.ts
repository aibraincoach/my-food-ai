const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const adminUuid=(v:unknown):v is string=>typeof v==='string'&&UUID.test(v);
export function record(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid admin content');return v as Record<string,unknown>;}
const text=(v:unknown):string=>{if(typeof v!=='string')throw Error('Invalid admin text');return v;};
const id=(v:unknown):string=>{if(!adminUuid(v))throw Error('Invalid admin id');return v;};
const numeric=(v:unknown):number|string|null=>{if(v===null)return null;if((typeof v==='number'||typeof v==='string')&&v!==''&&Number.isFinite(Number(v)))return v;throw Error('Invalid admin number');};
export function list(v:unknown,max=101):unknown[]{if(!Array.isArray(v)||v.length>max)throw Error('Invalid admin list');return v;}
function projectScreening(value:unknown){
 if(value===undefined)return{held:false,photos:[]}; // Pre-migration legacy data.
 const r=record(value);if(typeof r.held!=='boolean')throw Error('Invalid photo hold');
 return{held:r.held,photos:list(r.photos,100).map(value=>{const row=record(value);
  if(!['pending','none','sexual','nudity','minor_sexual_or_abusive','violence','unknown'].includes(String(row.verdict))||typeof row.verdict!=='string'||typeof row.released!=='boolean'||typeof row.missing_digest!=='boolean')throw Error('Invalid photo hold');
  return{media_id:id(row.media_id),generation:id(row.generation),verdict:row.verdict,released:row.released,missing_digest:row.missing_digest};
 })};
}
export function projectAdminPost(value:unknown){
 const r=record(value),postId=id(r.id);
 return {screening:projectScreening(r.screening),id:postId,user_id:id(r.user_id),caption:text(r.caption),eaten_at:text(r.eaten_at),created_at:text(r.created_at),status:text(r.status),visibility:text(r.visibility),servings:numeric(r.servings),
  items:list(r.items,200).map(value=>{const i=record(value);return{id:id(i.id),name:text(i.name),portion_text:i.portion_text===null?null:text(i.portion_text),portion_grams:numeric(i.portion_grams),calories:numeric(i.calories),protein_g:numeric(i.protein_g),carbs_g:numeric(i.carbs_g),fat_g:numeric(i.fat_g),fibre_g:numeric(i.fibre_g),sugar_g:numeric(i.sugar_g),sodium_mg:numeric(i.sodium_mg)};}),
  photos:list(r.photos,100).map(value=>{const p=record(value),mediaId=id(p.id);return{id:mediaId,position:numeric(p.position),width:numeric(p.width),height:numeric(p.height),url:`/api/admin/meals/${postId}/photos/${mediaId}`};}),
 };
}
export function projectAdminComment(value:unknown,format:(value:unknown)=>string){const c=record(value);if(c.author!=='user'&&c.author!=='model')throw Error('Invalid author');return{id:id(c.id),author:c.author,text:c.body===null?format(c.message):text(c.body),created_at:text(c.created_at),reverted_at:c.reverted_at===null?null:text(c.reverted_at)};}
export function projectAdminAudit(value:unknown){const r=record(value);if(!(typeof r.id==='number'&&Number.isSafeInteger(r.id))&&!(typeof r.id==='string'&&/^[0-9]+$/.test(r.id)))throw Error('Invalid audit id');return{id:String(r.id),actor_id:r.actor_id===null?null:id(r.actor_id),actor_kind:text(r.actor_kind),target_id:r.target_id===null?null:id(r.target_id),surface:text(r.surface),action:text(r.action),object_id:r.object_id===null?null:id(r.object_id),role_before:r.role_before===null?null:text(r.role_before),role_after:r.role_after===null?null:text(r.role_after),viewed_at:text(r.viewed_at)};}
