// Disposable timed-DDL tests restore the actual catalog they interrupted,
// including later writer changes. Historical migration text is not authority
// for the current function body or permissions.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {effectiveFunctions} from './sql-functions.mjs';
import {writerPlan,repairCopyPlan,savedSerializationPlan,hiddenNameBaseFunctions} from '../../scripts/lib/hidden-name-writers.mjs';
export function currentEffectiveFunctions(dir){
 const base=hiddenNameBaseFunctions(dir);
 const plans=[...writerPlan(base),repairCopyPlan(base),savedSerializationPlan(base)];
 // Project dynamic 0125 replacements at their historical replay position.
 // Later literal migrations retain authority over the final body.
 return effectiveFunctions(dir,file=>{
  const text=readFileSync(file,'utf8');
  if(!file.endsWith('/0125_hidden_japanese_retrieval_name.sql'))return text;
  return text+'\n'+plans.map(plan=>{const row=base.get(plan.signature.replace(/^public\./,''));assert.ok(row&&row.sql.includes(row.body),'0125 source definition must exist');return row.sql.replace(row.body,()=>plan.after);}).join('\n');
 });
}
const literal=value=>"'"+value.replaceAll("'","''")+"'";
const ident=value=>'"'+value.replaceAll('"','""')+'"';
const key=row=>row.signature.replace(/^public\./,'').replace(/,\s*/g,',');
const descriptor=row=>{const value={...row};delete value.definition;return value;};
export function assertFunctionCatalog(before,after){
 assert.deepEqual(after.map(descriptor),before.map(descriptor),'timed history must restore complete current function descriptors');
}
export const recordWriterKeys=[
 'persist_analysis_initial(uuid,jsonb,jsonb)',
 'persist_correction(uuid,uuid,uuid[],uuid,jsonb,jsonb)',
 'apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,jsonb)',
 'persist_photo_correction(uuid,uuid,uuid[],jsonb,jsonb,jsonb)',
 'persist_removed_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,jsonb)',
 'correct_barcode_item(uuid,uuid,text,text,numeric,text,jsonb,jsonb)',
];
export function currentFunctionRestorer(query,{additionalHistory=[]}={}){
 const root=new URL('../../supabase/',import.meta.url);
 const history=readFileSync(new URL('migrations/0084_structured_comment_messages.sql',root),'utf8')+readFileSync(new URL('rollback/0084_structured_comment_messages.down.sql',root),'utf8')+additionalHistory.map(file=>readFileSync(new URL(file,root),'utf8')).join('\n');
 const names=[...new Set([...history.matchAll(/(?:create(?:\s+or\s+replace)?|drop)\s+function\s+public\.(\w+)/gi)].map(match=>match[1]))].sort();
 assert.ok(names.length>6,'derive the whole0084 affected set, not just failing writers');
 const sql=`select coalesce(jsonb_agg(descriptor order by descriptor->>'signature'),'[]'::jsonb) from (
 select jsonb_build_object(
 'signature',format('%I.%I(%s)',n.nspname,p.proname,oidvectortypes(p.proargtypes)),
 'definition',pg_get_functiondef(p.oid),'definition_md5',md5(pg_get_functiondef(p.oid)),
 'body_md5',md5(p.prosrc),'owner',pg_get_userbyid(p.proowner),'config',to_jsonb(p.proconfig),
 'acl',coalesce((select jsonb_agg(jsonb_build_object('grantor',pg_get_userbyid(a.grantor),'grantee',case when a.grantee=0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end,'privilege',a.privilege_type,'grantable',a.is_grantable) order by a.grantee,a.grantor,a.privilege_type,a.is_grantable) from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a),'[]'::jsonb)
 ) descriptor from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.prokind='f' and p.proname=any(array[${names.map(literal).join(',')}]::text[])
 ) captured;`;
 const capture=()=>JSON.parse(query(sql));
 const captureRecords=()=>JSON.parse(query("select jsonb_build_object('count',count(*),'rows_md5',md5(coalesce(string_agg(to_jsonb(n)::text,E'\\n' order by post_item_id),'')))from public.item_nutrition n;"));
 const beforeRecords=captureRecords();
 const before=capture();assert.ok(before.length>0,'capture must return actual function descriptors');
 const effective=currentEffectiveFunctions(new URL('migrations/',root).pathname);
 const expectedKeys=[...effective.values()].filter(row=>names.includes(row.name)).map(row=>row.key).sort();
 assert.deepEqual(before.map(key).sort(),expectedKeys,'current catalog signatures must match effective source before history');
 for(const row of before)for(const grant of row.acl){
  assert.equal(grant.privilege,'EXECUTE','unsupported function privilege');
  assert.equal(grant.grantor,row.owner,'cannot reproduce a non-owner grantor safely');
 }
 const digests=rows=>recordWriterKeys.map(signature=>{
  const actual=rows.find(row=>key(row)===signature),source=effective.get(signature);
  assert.ok(actual&&source,'every current record writer must be present');
  const expected=createHash('md5').update(source.body).digest('hex');
  assert.equal(actual.body_md5,expected,signature+' must match current effective source');
  return{signature,actual:actual.body_md5,expected};
 });
 console.log('CURRENT_WRITERS_BEFORE '+JSON.stringify(digests(before)));
 const assertCurrent=()=>{const after=capture();assertFunctionCatalog(before,after);assert.deepEqual(captureRecords(),beforeRecords,'history must preserve existing nutrition records');console.log('CURRENT_WRITERS_AFTER '+JSON.stringify(digests(after)));};
 const restore=()=>{
  const changed=capture();let restore="begin;set local lock_timeout='1s';set local statement_timeout='5s';\n";
  for(const row of before)restore+=row.definition+';\nalter function '+row.signature+' owner to '+ident(row.owner)+';\n';
  for(const row of before){
   const current=changed.find(candidate=>candidate.signature===row.signature);
   const grantees=[...new Set([...row.acl,...(current?.acl??[])].map(grant=>grant.grantee))];
   restore+='set local role '+ident(row.owner)+';\n';
   if(grantees.length)restore+='revoke all privileges on function '+row.signature+' from '+grantees.map(role=>role==='PUBLIC'?'PUBLIC':ident(role)).join(',')+';\n';
   for(const grant of row.acl)restore+='grant execute on function '+row.signature+' to '+(grant.grantee==='PUBLIC'?'PUBLIC':ident(grant.grantee))+(grant.grantable?' with grant option':'')+';\n';
   restore+='reset role;\n';
  }
  query(restore+'commit;');
  assertCurrent();
 };
 restore.assertUnchanged=assertCurrent;
 return restore;
}
