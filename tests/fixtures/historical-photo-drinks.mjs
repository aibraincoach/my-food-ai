// Only migration-history tests install these retired objects, inside their
// rollback transaction, or a timed DDL lifecycle that restores retirement in
// finally. The migrated application catalog must not contain them.
import fs from 'node:fs';
import path from 'node:path';
import {effectiveFunctions} from './sql-functions.mjs';
export function historicalPhotoDrinks(){
 const dir=new URL('../../supabase/migrations/',import.meta.url).pathname;
 const table=fs.readFileSync(path.join(dir,'0040_composer_drinks.sql'),'utf8').split('create function public.publish_composer_drinks')[0];
 const names=['publish_composer_drinks','publish_photo_drink_operation','correct_composer_drinks'];
 const definitions=[...effectiveFunctions(dir,file=>Number.parseInt(path.basename(file),10)>84?'':fs.readFileSync(file,'utf8')).values()].filter(row=>names.includes(row.name));
 return table+definitions.map(row=>row.sql+`\nrevoke all on function public.${row.key} from public,anon,authenticated;\ngrant execute on function public.${row.key} to service_role;`).join('\n');
}
