// Generate ONE guarded existing rematch transaction; never connects to DB/Auth.
import fs from'node:fs';import path from'node:path';import{fileURLToPath}from'node:url';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const literal=value=>"'"+String(value).replaceAll("'","''")+"'";
export function prepareOneRematch(input,rematchSql){
 // Keep the original JSON text for the SQL comparison; JavaScript numbers cannot hold every phash.
 const snapshot=typeof input==='string'?JSON.parse(input):input;
 if(!snapshot||!['items','jobs','comments','media','intake_logs','saved_meals'].every(k=>Array.isArray(snapshot[k])))throw Error('Complete snapshot arrays required.');
 const p=snapshot.post,items=snapshot.items.filter(i=>i.superseded_at===null);
 if(!p||!uuid.test(p.id)||!p.id.startsWith('b404dbc7-')||!uuid.test(p.user_id)||p.status!=='ready'||!p.analysis_initialized_at||p.deleted_at||p.source_post_id||items?.length!==1)throw Error('Exact ready original laksa snapshot required.');
 const i=items[0],n=i.nutrition;if(!uuid.test(i.id)||i.source!=='model'||i.gtin||i.not_eaten_grams!=null||Number(i.portion_grams)!==650||n?.source_ref!=='2709146'||Number(n.calories)!==331.5||!Array.isArray(n.micronutrients)||n.micronutrients.some(x=>x.userEntered===true))throw Error('Expected the 650 g laksa at 331.5 kcal from reference 2709146, without manual nutrition.');
 if(!/\blaksa\b/i.test(i.name)||snapshot.jobs?.some(j=>['queued','running'].includes(j.status))||snapshot.comments?.some(c=>c.author==='user'&&!c.reverted_at)||snapshot.media?.filter(m=>m.kind==='photo'&&!m.not_eaten).length!==1||snapshot.media.some(m=>m.kind==='photo'&&m.not_eaten)||snapshot.intake_logs?.some(l=>l.source==='sheet'))throw Error('Protected/inflight/multiple source refused.');
 if(!/^begin;[\s\S]*commit;\s*$/i.test(rematchSql.trim()))throw Error('Existing rematch envelope changed.');
 const body=rematchSql.trim().replace(/^begin;\s*/i,'').replace(/commit;$/i,'');
 const encoded=typeof input==='string'?input:JSON.stringify(snapshot,(_key,value)=>{
  if(Number.isInteger(value)&&!Number.isSafeInteger(value))throw Error('Unsafe numeric snapshot; provide original JSON text.');
  return value;
 });
 let tag='$prepared_guard$';while(encoded.includes(tag))tag=tag.slice(0,-1)+'x$';
 const current=`jsonb_build_object('post',to_jsonb(p)-'search_tsv','items',(select coalesce(jsonb_agg(to_jsonb(i)||jsonb_build_object('nutrition',to_jsonb(n))order by i.created_at,i.id),'[]')from public.post_items i left join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p.id),'intake_logs',(select coalesce(jsonb_agg(to_jsonb(l)order by l.created_at,l.id),'[]')from public.intake_logs l where l.post_id=p.id),'comments',(select coalesce(jsonb_agg(to_jsonb(c)order by c.created_at,c.id),'[]')from public.post_comments c where c.post_id=p.id),'media',(select coalesce(jsonb_agg(to_jsonb(m)-'photo_secret'order by m.position,m.id),'[]')from public.post_media m where m.post_id=p.id),'saved_meals',(select coalesce(jsonb_agg(to_jsonb(s)order by s.id),'[]')from public.saved_meals s where s.source_post_id=p.id),'jobs',(select coalesce(jsonb_agg(to_jsonb(j)order by j.created_at,j.id),'[]')from public.jobs j where j.post_id=p.id))`;
 return `\\set ON_ERROR_STOP on\n\\set post ${p.id}\nbegin;set local lock_timeout='1s';set local statement_timeout='5s';\ndo ${tag}declare expected jsonb:=${literal(encoded)}::jsonb;actual jsonb;begin\nperform 1 from public.posts where id=${literal(p.id)}::uuid for update;if not found then raise exception 'Meal missing'using errcode='40001';end if;select ${current} into actual from public.posts p where p.id=${literal(p.id)}::uuid;\nif actual is distinct from expected then raise exception 'Prepared rematch snapshot drift'using errcode='40001';end if;\nend ${tag};\n${body}\ncommit;\n`;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [input,output]=process.argv.slice(2);if(!input||!output)throw Error('Provide exact private snapshot and new private SQL output paths.');
 const f=fs.openSync(input,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);let snapshot;try{const s=fs.fstatSync(f);if(!s.isFile()||s.uid!==process.getuid()||(s.mode&0o777)!==0o600||s.nlink!==1||s.size>2097152)throw Error('Private snapshot custody differs.');snapshot=fs.readFileSync(f,'utf8');const after=fs.fstatSync(f);if(after.size!==s.size||after.mtimeMs!==s.mtimeMs||after.ctimeMs!==s.ctimeMs)throw Error('Snapshot changed.');}finally{fs.closeSync(f);}
 const parent=fs.lstatSync(path.dirname(output));if(!parent.isDirectory()||parent.isSymbolicLink()||parent.uid!==process.getuid()||(parent.mode&0o777)!==0o700)throw Error('Owned private output directory required.');
 const sql=prepareOneRematch(snapshot,fs.readFileSync(new URL('../numbers/11-rematch.sql',import.meta.url),'utf8'));const o=fs.openSync(output,'wx',0o600);try{fs.writeFileSync(o,sql);fs.fsyncSync(o);}finally{fs.closeSync(o);}console.log('Guarded one-meal SQL prepared. No database connection or job executed.');
}
