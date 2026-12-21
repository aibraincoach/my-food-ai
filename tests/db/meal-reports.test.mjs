import test from 'node:test';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {connection} from './sharing-helpers.mjs';

for(const file of ['NATIVE-CONTROLS.UNRUN.sql','MEAL-UNCHANGED.UNRUN.sql','FOOD-GROUP-CONTROLS.UNRUN.sql','LEGACY-VOTE-CONTROLS.UNRUN.sql']){
 test('meal report native transaction ('+(file==='MEAL-UNCHANGED.UNRUN.sql'?'record_meal_report before/after meal rows + saved note':file)+'): '+file,()=>{
  const source=readFileSync(new URL('../../docs/1468-meal-reports/'+file,import.meta.url),'utf8');
  execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','--dbname',connection(),'-v','ON_ERROR_STOP=1'],{
   input:source,encoding:'utf8',timeout:20000,maxBuffer:1024*1024,
  });
 });
}
