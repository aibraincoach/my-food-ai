import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
/** Puts one made-up USDA record in our own food tables, where the matcher looks first. Returns its removal. Disposable stack only. */
export function ourFood({table='usda-sr',record,name,kcal,protein,fat,carbs}){
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');const url=process.env.SUPABASE_DB_URL;assert.equal(new URL(url).hostname,'127.0.0.1');
 const run=text=>{const r=spawnSync('psql',['-Xq','--dbname',url,'-v','ON_ERROR_STOP=1'],{input:text,encoding:'utf8',timeout:15000});assert.ifError(r.error);assert.equal(r.status,0,r.stderr);};
 const quote=value=>`'${String(value).replaceAll("'","''")}'`,nutrients=JSON.stringify({1003:protein,1004:fat,1005:carbs,1008:kcal});
 run(`insert into public.reference_foods(food_table,record,release,name,food_group,nutrients,record_sha256)values(${quote(table)},${quote(record)},'test',${quote(name)},'Baked Products',${quote(nutrients)},repeat('a',64));`);
 return ()=>run(`delete from public.reference_foods where food_table=${quote(table)} and record=${quote(record)};`);
}
