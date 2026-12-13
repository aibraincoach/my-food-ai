import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import{effectiveFunctions}from'./fixtures/sql-functions.mjs';
import{leftoversCompositionPlan}from'../scripts/lib/leftovers-snapshot-composition.mjs';
import{replaceOnce,hiddenNameBaseFunctions,writerPlan,hiddenNameMigration,repairCopyPlan,savedSerializationPlan}from'../scripts/lib/hidden-name-writers.mjs';
const dir='supabase/migrations',file='0131_leftovers_snapshot.sql';
test('both current0125 writers gain only snapshot guards, retaining every hidden/source fact',()=>{
 const actual=effectiveFunctions(dir),plan=leftoversCompositionPlan(dir);assert.equal(plan.length,2);
 for(const row of plan){assert.equal(actual.get(row.signature.slice(7)).file,file);assert.equal(actual.get(row.signature.slice(7)).body,row.after);let reversed=row.after;for(const[before,after]of [...row.changes].reverse())reversed=replaceOnce(reversed,after,before);assert.equal(reversed,row.before);assert.match(row.after,/resolution,name_ja\)/);assert.match(row.after,/\(n\)\?'name_ja' then public.read_item_name_ja/);assert.match(row.after,/lineage.name=old.name/);assert.match(row.after,/record_source.source_ref=n->>'source_ref'/);assert.match(row.after,/leftovers_snapshot/);assert.match(row.after,/numeric\+\(v->>'not_eaten_grams'\)::numeric is distinct from old.portion_grams\+coalesce/);}
 assert.deepEqual(plan.map(p=>p.beforeMd5),['ef66090babaeebe48ea6b75449462691','205fa6806f9d0b47bc44f183eb1f8cd0']);
});
test('immutable0125 historical generation excludes later snapshot replacements',()=>{
 const base=hiddenNameBaseFunctions(dir),plan=[...writerPlan(base),repairCopyPlan(base),savedSerializationPlan(base)];assert.equal(hiddenNameMigration(plan),fs.readFileSync(dir+'/0125_hidden_japanese_retrieval_name.sql','utf8'));assert.ok(!base.get('apply_post_remainder(uuid,uuid,uuid,uuid[],jsonb,jsonb)').body.includes('leftovers_snapshot'));
 assert.equal(fs.existsSync(dir+'/0119_leftovers_snapshot.sql'),false);
});
test('0131 refuses stale writer bodies before any replacement and checks both composed bodies',()=>{
 const sql=fs.readFileSync(dir+'/'+file,'utf8');for(const row of leftoversCompositionPlan(dir)){assert.ok(sql.indexOf(row.beforeMd5)<sql.indexOf('CREATE OR REPLACE FUNCTION'));assert.ok(sql.includes(row.afterMd5));}assert.match(sql,/lock_timeout='1s'/);assert.match(sql,/statement_timeout='5s'/);assert.match(sql,/p_reader_format is distinct from 4/);
});
