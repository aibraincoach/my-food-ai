import test from'node:test';import assert from'node:assert/strict';import{readFileSync}from'node:fs';import{checkLedgerFiles,statements}from'../scripts/lib/migration-ledger.mjs';import{currentMigrations,mainMigrations}from'../scripts/check-migrations.mjs';
const seed="begin;create table public.schema_ledger(version text);insert into public.schema_ledger(version,name)values('0001','old'),('0126','schema_ledger');commit;";
const base=()=>new Map([['0001_old.sql','select 1;']]);const files=()=>new Map([...base(),['0126_schema_ledger.sql',seed]]);
test('current literal seed and all embedded branch versions match; all origin/main migration bytes remain unchanged',()=>{const result=checkLedgerFiles(currentMigrations(),mainMigrations());assert.equal(result.versions.length,currentMigrations().size);assert.deepEqual(JSON.parse(readFileSync('src/lib/health/schema-versions.json','utf8')),result.versions);assert.ok(result.versions.includes('0005b'));});
test('new migration without final own version/name insert fails; exact atomic footer passes',()=>{const f=files(),name='0127_new_change.sql';for(const sql of ["begin;select 1;commit;","begin;insert into public.schema_ledger(version,name)values('0128','new_change');commit;","begin;insert into public.schema_ledger(version,name)values('0127','wrong');commit;","insert into public.schema_ledger(version,name)values('0127','new_change');","begin;insert into public.schema_ledger(version,name)values('0127','new_change');select 1;commit;"]){f.set(name,sql);assert.throws(()=>checkLedgerFiles(f,base()));}f.set(name,"begin;select 1;insert into public.schema_ledger(version,name)values('0127','new_change');commit;");assert.equal(checkLedgerFiles(f,base()).versions.at(-1),'0127');});
test('changed/deleted historical files and backwards-numbered new files fail closed',()=>{for(const change of [f=>f.set('0001_old.sql','select 2;'),f=>f.delete('0001_old.sql'),f=>f.set('0119_open_pr.sql','select 1;')]){const f=files();change(f);assert.throws(()=>checkLedgerFiles(f,base()));}});
test('seed omits/duplicates/substitutes no prior or own version',()=>{for(const mutation of [s=>s.replace("('0001','old'),",''),s=>s.replace("('0001','old'),","('0001','old'),('0001','old'),"),s=>s.replace("('0126','schema_ledger')","('0126','other')")]){const f=files();f.set('0126_schema_ledger.sql',mutation(seed));assert.throws(()=>checkLedgerFiles(f,base()),/literal seed/);}});
test('comments, quoted strings, nested block comments and dollar function bodies cannot fake executed ledger footer',()=>{const f=files();for(const body of ["-- insert into public.schema_ledger(version,name)values('0127','new_change');\nselect 1;","/* outer /* insert into public.schema_ledger */ end */ select 1;","select 'insert into public.schema_ledger';","do $body$begin insert into public.schema_ledger(version,name)values('0127','new_change');end$body$;"]){f.set('0127_new_change.sql','begin;'+body+'commit;');assert.throws(()=>checkLedgerFiles(f,base()));}assert.equal(statements("select ';';-- ;\ndo $$begin perform ';';end$$;").length,2);});

test('two files cannot claim the same primary-key ledger version',()=>{const f=files();for(const name of['first','second'])f.set('0127_'+name+'.sql',"begin;insert into public.schema_ledger(version,name)values('0127','"+name+"');commit;");assert.throws(()=>checkLedgerFiles(f,base()),/Duplicate migration version/);});

const unsupportedControls=[
 'BEGIN','BEGIN WORK','START TRANSACTION','START /*gap*/ TRANSACTION',
 'COMMIT','COMMIT WORK','COMMIT TRANSACTION','COMMIT AND CHAIN','COMMIT AND NO CHAIN',
 'COMMIT /*gap*/ WORK AND CHAIN','COMMIT PREPARED \'owned\'',
 'END','END WORK','END TRANSACTION','END AND CHAIN',
 'ROLLBACK','ROLLBACK WORK','ROLLBACK TRANSACTION','ROLLBACK AND CHAIN',
 'ROLLBACK TO s','ROLLBACK TO SAVEPOINT s','ROLLBACK PREPARED \'owned\'',
 'ABORT','ABORT WORK','ABORT TRANSACTION AND NO CHAIN',
 'PREPARE TRANSACTION \'owned\'','PREPARE -- gap\n TRANSACTION \'owned\'',
 'SAVEPOINT s','RELEASE s','RELEASE SAVEPOINT s',
 'SET TRANSACTION READ ONLY','SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY',
];
for(const control of unsupportedControls)test('rejects intermediate top-level transaction control: '+control.replaceAll('\n',' '),()=>{
 const f=files();f.set('0127_new_change.sql',"BEGIN;CREATE TABLE example(id integer);\n"+control+";SELECT 1;INSERT INTO public.schema_ledger(version,name)VALUES('0127','new_change');COMMIT;");
 assert.throws(()=>checkLedgerFiles(f,base()),/one explicit transaction/);
});
test('outer boundaries are strictly bare while quoted/comment/function-body controls remain inert',()=>{
 const footer="insert into public.schema_ledger(version,name)values('0127','new_change');";
 for(const [begin,commit]of[['BEGIN WORK','COMMIT'],['START TRANSACTION','COMMIT'],['BEGIN','COMMIT WORK'],['BEGIN','END'],['BEGIN','COMMIT AND CHAIN']]){const f=files();f.set('0127_new_change.sql',begin+';'+footer+commit+';');assert.throws(()=>checkLedgerFiles(f,base()),/one explicit transaction/);}
 const f=files();f.set('0127_new_change.sql',"/* lead */ BEGIN;SELECT 'COMMIT WORK; END; ROLLBACK';-- COMMIT AND CHAIN;\n/* outer /* END; */ SAVEPOINT s; */ DO $body$BEGIN PERFORM 'END; COMMIT TRANSACTION'; END$body$;"+footer+"/* gap */ COMMIT;-- trailing END;\n");
 assert.equal(checkLedgerFiles(f,base()).versions.at(-1),'0127');
});
