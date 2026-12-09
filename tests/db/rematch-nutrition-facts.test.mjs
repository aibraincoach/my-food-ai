import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import{spawnSync}from'node:child_process';
test('rematch and fresh nutrition agree on every column; extraction preserves pre-0103 rows',()=>{
 const db=process.env.TEST_SQL_DATABASE_URL;assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(db).hostname));
 const source=fs.readFileSync('supabase/migrations/0090_nutrition_resolution_facts.sql','utf8');
 const old=source.match(/CREATE OR REPLACE FUNCTION public\.persist_analysis_initial\(p_post_id uuid, p_items jsonb, p_summary text\)[\s\S]*?\$function\$;/);assert.ok(old,'Pinned legacy body is available for the before/after comparison');
 const input="begin;set local statement_timeout='5s';create temp table nutrition_installed_writer as select pg_get_functiondef('public.persist_analysis_initial(uuid,jsonb,text)'::regprocedure) definition;\n"+old[0]+'\n'+fs.readFileSync('tests/fixtures/rematch-nutrition-facts.sql','utf8')+'\nrollback;';
 const result=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1','--dbname',db],{input,encoding:'utf8',timeout:15000});assert.ifError(result.error);assert.equal(result.status,0,result.stderr);
});
