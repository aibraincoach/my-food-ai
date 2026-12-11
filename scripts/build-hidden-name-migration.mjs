import{readFileSync,writeFileSync}from'node:fs';import path from'node:path';import{fileURLToPath}from'node:url';
import{effectiveFunctions}from'../tests/fixtures/sql-functions.mjs';import{writerPlan,repairCopyPlan,savedSerializationPlan,hiddenNameMigration}from'./lib/hidden-name-writers.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),dir=path.join(root,'supabase/migrations');
const functions=effectiveFunctions(dir,file=>path.basename(file).startsWith('0125_')?'':readFileSync(file,'utf8'));
const plan=[...writerPlan(functions),repairCopyPlan(functions),savedSerializationPlan(functions)],sql=hiddenNameMigration(plan);
if(process.argv.includes('--check')){if(readFileSync(path.join(dir,'0125_hidden_japanese_retrieval_name.sql'),'utf8')!==sql)throw Error('Hidden-name migration drift');}
else writeFileSync(path.join(dir,'0125_hidden_japanese_retrieval_name.sql'),sql);
console.log(JSON.stringify({insertWriters:16,updateWriters:1,savedSerializers:1,unicode:process.versions.unicode,nativeSqlExecuted:false}));
