import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {psqlRead} from './psql-read.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Whole food rows, including historical revisions and nutrition, are immutable
// during this repair. Only outline fields and derived search/update metadata vary.
export function snapshotSql(postId){
 assert.match(postId,uuid);
 return `select jsonb_build_object('postId',p.id,'ownerId',p.user_id,'status',p.status,
 'identifyHost',p.identify_host,'caption',p.caption,'authorLocale',p.author_locale,
 'itemCount',jsonb_array_length(c.items),'storedCalories',(select sum(n.calories) from public.current_post_items i join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p.id),
 'foodFingerprint',md5(jsonb_build_array(to_jsonb(p)-'search_tsv'-'updated_at',a.food,n.rows)::text),
 'revisionFingerprint',md5(jsonb_build_array(to_jsonb(p),a.full_rows,n.rows,m.rows)::text),
 'items',c.items,'media',m.rows)
 from public.posts p
 cross join lateral(select coalesce(jsonb_agg(to_jsonb(i) order by i.id),'[]') items from public.current_post_items i where i.post_id=p.id)c
 cross join lateral(select coalesce(jsonb_agg(to_jsonb(i)-'box'-'mask_path'-'updated_at' order by i.id),'[]') food,
 coalesce(jsonb_agg(to_jsonb(i) order by i.id),'[]') full_rows from public.post_items i where i.post_id=p.id)a
 cross join lateral(select coalesce(jsonb_agg(to_jsonb(n) order by n.post_item_id),'[]') rows from public.item_nutrition n join public.post_items i on i.id=n.post_item_id where i.post_id=p.id)n
 cross join lateral(select coalesce(jsonb_agg(to_jsonb(m) order by m.id),'[]') rows from public.post_media m where m.post_id=p.id)m
 where p.id='${postId}' and p.deleted_at is null`;
}
export function readOutlineSnapshot(postId){const result=psqlRead(snapshotSql(postId));assert.ok(result.trim(),'Meal not found');return JSON.parse(result);}
export function commitOutlineSql(before,patches){
 assert.match(before.postId,uuid);assert.match(before.ownerId,uuid);
 assert.ok(patches.length>0&&patches.length<=before.itemCount);
 const data=JSON.stringify(patches),expected=JSON.stringify(before);
 // Dollar quoted JSON cannot terminate this delimiter; data also travels on stdin.
 assert.ok(!data.includes('$outline$')&&!expected.includes('$outline$'));
 return `begin isolation level serializable;
 set local statement_timeout='15s';set local lock_timeout='3s';
 select id from public.posts where id='${before.postId}' for update;
 create temp table outline_expected on commit drop as select $outline$${expected}$outline$::jsonb value;
 create temp table outline_before on commit drop as ${snapshotSql(before.postId)};
 do $$begin
 if (select count(*) from outline_before)<>1 or not exists(select 1 from outline_before b,outline_expected e where b.jsonb_build_object->>'revisionFingerprint'=e.value->>'revisionFingerprint' and b.jsonb_build_object->>'ownerId'=e.value->>'ownerId' and b.jsonb_build_object->>'status'='ready') then raise exception 'Outline revision changed';end if;
 end$$;
 create temp table outline_patches on commit drop as select * from jsonb_to_recordset($outline$${data}$outline$::jsonb) as x("itemId" uuid,box jsonb,"maskPath" text);
 do $$begin
 if (select count(*) from outline_patches)<>(select count(distinct "itemId") from outline_patches) or exists(select 1 from outline_patches x left join public.current_post_items i on i.id=x."itemId" and i.post_id='${before.postId}' where i.id is null or i.mask_path is not null or x."maskPath" not like '${before.ownerId}/${before.postId}/masks/%') then raise exception 'Outline patch refused';end if;
 end$$;
 update public.post_items i set box=x.box,mask_path=x."maskPath" from outline_patches x where i.id=x."itemId" and i.post_id='${before.postId}';
 create temp table outline_after on commit drop as ${snapshotSql(before.postId)};
 do $$begin
 if not exists(select 1 from outline_before b,outline_after a where b.jsonb_build_object->>'foodFingerprint'=a.jsonb_build_object->>'foodFingerprint' and b.jsonb_build_object->>'itemCount'=a.jsonb_build_object->>'itemCount' and b.jsonb_build_object->>'status'=a.jsonb_build_object->>'status') then raise exception 'Atomic outline nutrition invariant failed';end if;
 end$$;
 select jsonb_build_object from outline_after;
 commit;`;
}
export function commitOutlinePatches(before,patches,{execute=execFileSync}={}){
 const db=new URL(process.env.SUPABASE_DB_URL),env={PATH:process.env.PATH,PGHOST:db.hostname,PGPORT:db.port||'5432',PGDATABASE:decodeURIComponent(db.pathname.slice(1)),PGUSER:decodeURIComponent(db.username),PGPASSWORD:decodeURIComponent(db.password),PGSSLMODE:db.searchParams.get('sslmode')||'require',PGCONNECT_TIMEOUT:'5'};
 let output;try{output=execute('psql',['-XqAt','-v','ON_ERROR_STOP=1','-f','-'],{input:commitOutlineSql(before,patches),env,encoding:'utf8',timeout:20000,maxBuffer:4<<20,stdio:['pipe','pipe','pipe']});}catch(error){const line=String(error.stderr??'').split('\n').find(line=>/\bERROR:/.test(line));const reason=line?line.slice(line.indexOf('ERROR:')+6).trim():'No SQL ERROR received; commit outcome may be unknown';const message='Atomic outline transaction refused (psql exit '+(error.status??'unavailable')+'): '+safeOutlineErrorText(reason);throw line?new Error(message):new OutlineCommitOutcomeUnknown(message);}
 return JSON.parse(output.trim().split('\n').at(-1));
}

/** Diagnostics are private but still must never retain connection URLs or keys. */
export function safeOutlineErrorText(text){
 let safe=String(text).replace(/(?:postgres(?:ql)?|https?):\/\/[^\s]+/gi,'[redacted-url]');
 const values=[process.env.SUPABASE_SECRET_KEY,process.env.MODEL_API_KEY,process.env.R2_SECRET_ACCESS_KEY];
 try{values.push(decodeURIComponent(new URL(process.env.SUPABASE_DB_URL).password));}catch{}
 for(const value of values)if(value)safe=safe.split(value).join('[redacted-secret]');return safe.slice(0,2000);
}
export function outlineErrorEvidence(error,depth=0){return{name:error instanceof Error?error.name:'UnknownError',message:safeOutlineErrorText(error instanceof Error?error.message:String(error)),...(error instanceof AggregateError&&depth<3?{errors:error.errors.map(part=>outlineErrorEvidence(part,depth+1))}:{})};}

export class OutlineCommitOutcomeUnknown extends Error{constructor(message){super(message);this.name="OutlineCommitOutcomeUnknown";this.outcomeUnknown=true;}}

export function isOutlineCommitOutcomeUnknown(error){return error instanceof Error&&error.name==='OutlineCommitOutcomeUnknown'&&error.outcomeUnknown===true;}
