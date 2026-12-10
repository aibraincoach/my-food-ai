import fs from 'node:fs';import path from 'node:path';import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {effectiveFunctions,nutritionWriters,signature} from './fixtures/sql-functions.mjs';
import {migrationOrder} from '../scripts/lib/migration-order.mjs';
const dir=new URL('../supabase/migrations/',import.meta.url).pathname;
// Retain the independent16 original caller inventory and exact reviewed rewrite
// contracts; the retired saved writer is replaced by the atomic publisher.
const expected=JSON.parse(fs.readFileSync(new URL('./fixtures/item-record-writers.json',import.meta.url)));
const contracts=JSON.parse(fs.readFileSync(new URL('../docs/1537-nutrition-writer/REWRITE-CONTRACTS.json',import.meta.url)));
const canonical=key=>{const p=key.indexOf('(');return signature(key.slice(0,p).replace(/^public\./,''),key.slice(p+1,-1),false);};
const helper=canonical(contracts.helperSignature),retired='copy_owned_saved_meal(uuid,timestamp with time zone)';
const publisher='publish_resolved_saved_copy_operation(uuid,uuid,timestamp with time zone,text,uuid,jsonb,jsonb,jsonb,jsonb,text)';
const delegationHashes=new Map(contracts.callers.filter(row=>canonical(row.signature)!==retired).map(row=>[canonical(row.signature),row.afterBodySha256]));
// The publisher is new code, independently reviewed with its full14-field call.
delegationHashes.set(publisher,'81232a5c2b7652a3930b5182be8cd2e97b28b5b911ec53f26f08a82fb0411980');
const delegates=row=>/\b(?:perform|select)\s+public\.store_item_nutrition\s*\(/i.test(row.body);
function audit(read){
 const functions=effectiveFunctions(dir,read),writers=nutritionWriters(functions);
 assert.deepEqual(writers.map(x=>x.key),[helper],'one reviewed typed nutrition INSERT writer');
 for(const row of writers){
  assert.equal(row.file,'0122_shared_nutrition_writer.sql');
  const inserts=[...row.body.matchAll(/\binsert\s+into\s+(?:public\.)?item_nutrition\s*\(([^)]*)\)/gi)];
  assert.ok(inserts.length,row.key+' requires explicit nutrition columns');
  assert.equal(inserts.length,[...row.body.matchAll(/\binsert\s+into\s+(?:public\.)?item_nutrition\b/gi)].length,row.key+' has an implicit nutrition insert');
  for(const insert of inserts){const cols=insert[1].split(',').map(x=>x.trim());for(const column of ['record_description','record_data_type'])assert.ok(cols.includes(column),row.key+' missing '+column);assert.deepEqual(cols,contracts.callers[0].columns,'typed helper preserves all14 column positions');}
  const values=row.body.match(/\bvalues\s*\(([^)]*)\)/i);assert.ok(values,'typed helper explicit values');assert.deepEqual(values[1].split(',').map(value=>value.trim()),contracts.callers[0].columns.map(column=>'p_'+column),'typed helper preserves all14 value positions');
 }
 const callers=[...functions.values()].filter(delegates);
 assert.deepEqual(callers.map(row=>row.key).sort(),[...delegationHashes.keys()].sort(),'complete16 current delegations');
 assert.equal(functions.has(retired),false,'old saved nutrition writer must remain retired');
 for(const row of callers)assert.equal(createHash('sha256').update(row.body).digest('hex'),delegationHashes.get(row.key),row.key+' reviewed delegation changed');
 return writers;
}
test('one private typed INSERT writer carries both fields and all16 reviewed delegations retain exact bodies',()=>{
 assert.equal(contracts.callers.length,16);
 assert.deepEqual(contracts.callers.map(row=>canonical(row.signature)).sort(),expected.map(row=>row.signature).sort(),'all16 original callers remain accounted for');
 const [row]=audit();assert.match(row.sql,/security invoker/i);
 const sql=fs.readFileSync(path.join(dir,row.file),'utf8');
 assert.ok(sql.includes('revoke all on function '+contracts.helperSignature+' from public,anon,authenticated,service_role;'),'typed helper has no client or service shortcut');
 assert.doesNotMatch(sql,/grant\s+execute\s+on\s+function\s+public\.store_item_nutrition/i);
});
test('fresh analysis and operator rematch both delegate to the same private JSON adapter and typed writer',()=>{
 const functions=effectiveFunctions(dir);
 for(const key of ['persist_analysis_initial(uuid,jsonb,text)','persist_operator_rematch(uuid,uuid,uuid[],jsonb)']){
  const row=functions.get(key);assert.ok(row,key);assert.match(row.sql,/security definer/i);assert.match(row.body,/perform\s+public\.write_item_nutrition\(/i);assert.doesNotMatch(row.body,/insert\s+into\s+public\.item_nutrition/i);
 }
 assert.match(functions.get('write_item_nutrition(uuid,jsonb)').body,/select\s+public\.store_item_nutrition\(/i);
});
test('a future nutrition writer fails CI whether or not it supplies the pair',()=>{
 for(const columns of ['post_item_id','post_item_id,record_description,record_data_type'])assert.throws(()=>audit(file=>fs.readFileSync(file,'utf8')+(path.basename(file)==='0087_item_record_description.sql'?`\ncreate function public.unreviewed_writer()returns void language sql as $$insert into public.item_nutrition(${columns})values(${columns.split(',').map(()=> 'null').join(',')});$$;`:'')),/one reviewed typed nutrition INSERT writer/);
});
test('omitting either field from the sole effective INSERT writer fails CI',()=>{
 for(const writer of audit())for(const column of ['record_description','record_data_type']){
  const mutated=writer.sql.replace(/(insert\s+into\s+public\.item_nutrition\s*\([^)]*)\)/i,part=>part.replace(new RegExp(',\\s*'+column),''));assert.notEqual(mutated,writer.sql,'mutation reached '+writer.key);
  assert.throws(()=>audit(file=>{const text=fs.readFileSync(file,'utf8');return path.basename(file)===writer.file?text.replace(writer.sql,()=>mutated):text;}),new RegExp('missing '+column),writer.key);
 }
});
test('misrouting either record field in any of the16 delegations fails CI',()=>{
 const callers=[...effectiveFunctions(dir).values()].filter(delegates);assert.equal(callers.length,16);
 for(const row of callers)for(const column of ['record_description','record_data_type']){
  const mutated=row.sql.replace(new RegExp('\\b'+column+'\\b'),column==='record_description'?'record_data_type':'record_description');assert.notEqual(mutated,row.sql,'mutation reached '+row.key);
  assert.throws(()=>audit(file=>{const text=fs.readFileSync(file,'utf8');return path.basename(file)===row.file?text.replace(row.sql,()=>mutated):text;}),/reviewed delegation changed/,row.key);
 }
});
test('0087 preserves every prior writer body outside its nutrition insert',()=>{
 // Bound at 0087 in the authored replay order (0089 repairs precede the pending writers).
 const order=migrationOrder(fs.readdirSync(dir)),through=new Set(order.slice(0,order.indexOf('0087_item_record_description.sql')+1));
 const at0087=(file,omit)=>!through.has(path.basename(file))||omit&&path.basename(file)==='0087_item_record_description.sql'?'':fs.readFileSync(file,'utf8');
 const before=nutritionWriters(effectiveFunctions(dir,file=>at0087(file,true)));
 const after=nutritionWriters(effectiveFunctions(dir,file=>at0087(file,false)));
 const withoutInsert=body=>body.replace(/\binsert\s+into\s+public\.item_nutrition\b[^;]*;/gi,'NUTRITION_INSERT');
 for(const row of after)assert.equal(withoutInsert(row.body),withoutInsert(before.find(x=>x.key===row.key).body),row.key+' changed unrelated behavior');
});
