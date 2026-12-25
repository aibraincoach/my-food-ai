import fs from 'node:fs';import path from 'node:path';import test from 'node:test';import assert from 'node:assert/strict';
import {effectiveFunctions,nutritionWriters} from './fixtures/sql-functions.mjs';
import {migrationOrder} from '../scripts/lib/migration-order.mjs';
const dir=new URL('../supabase/migrations/',import.meta.url).pathname;
const expected=JSON.parse(fs.readFileSync(new URL('./fixtures/item-record-writers.json',import.meta.url)));
function audit(read){const writers=nutritionWriters(effectiveFunctions(dir,read));assert.deepEqual(writers.map(x=>x.key),expected.map(x=>x.signature));for(const row of writers){const inserts=[...row.body.matchAll(/\binsert\s+into\s+(?:public\.)?item_nutrition\s*\(([^)]*)\)/gi)];assert.ok(inserts.length,row.key+' requires explicit nutrition columns');assert.equal(inserts.length,[...row.body.matchAll(/\binsert\s+into\s+(?:public\.)?item_nutrition\b/gi)].length,row.key+' has an implicit nutrition insert');for(const insert of inserts){const cols=insert[1].split(',').map(x=>x.trim());assert.ok(cols.includes('record_description'),row.key+' missing record_description');assert.ok(cols.includes('record_data_type'),row.key+' missing record_data_type');}}return writers;}
test('every effective SQL nutrition writer declares both record fields, including retained overloads',()=>{const rows=audit();assert.deepEqual(rows.map(x=>[x.key,x.file]),expected.map(x=>[x.signature,['apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,jsonb)','apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,text)'].includes(x.signature)?'0131_leftovers_snapshot.sql':x.signature==='write_item_nutrition(uuid,jsonb)'?'0106_hot_pot_rematch.sql':x.signature==='copy_owned_post(uuid,timestamp with time zone)'?'0202_copy_items_without_nutrition.sql':'0090_nutrition_resolution_facts.sql']));});
test('fresh analysis and operator rematch both delegate to the same private nutrition writer',()=>{
 const functions=effectiveFunctions(dir);
 for(const key of ['persist_analysis_initial(uuid,jsonb,text)','persist_operator_rematch(uuid,uuid,uuid[],jsonb)']){
  const row=functions.get(key);assert.ok(row,key);assert.match(row.sql,/security definer/i);assert.match(row.body,/perform\s+public\.write_item_nutrition\(/i);assert.doesNotMatch(row.body,/insert\s+into\s+public\.item_nutrition/i);
 }
});
test('a future nutrition writer without the pair fails the CI inventory',()=>{assert.throws(()=>audit(file=>fs.readFileSync(file,'utf8')+(path.basename(file)==='0087_item_record_description.sql'?"\ncreate function public.unreviewed_writer() returns void language sql as $$ insert into public.item_nutrition(post_item_id) values(null); $$;":'')));});
test('omitting either field from any effective writer fails the CI inventory',()=>{
 for(const writer of audit())for(const column of ['record_description','record_data_type']){
  const mutated=writer.sql.replace(/(insert\s+into\s+public\.item_nutrition\s*\([^)]*)\)/i,part=>part.replace(new RegExp(',\\s*'+column),''));assert.notEqual(mutated,writer.sql,'mutation reached '+writer.key);
  assert.throws(()=>audit(file=>{const text=fs.readFileSync(file,'utf8');return path.basename(file)===writer.file?text.replace(writer.sql,()=>mutated):text;}),new RegExp('missing '+column),writer.key);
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
