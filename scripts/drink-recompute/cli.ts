import {spawnSync} from 'node:child_process';
import {mkdirSync,writeFileSync,readFileSync,lstatSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {planRecompute,digest,countSql,mutationSql,type Plan,type Meal} from './service';
const [mode,input,approval,output]=process.argv.slice(2);
if(!['count','apply','restore'].includes(mode)||!input||(mode!=='count'&&(!approval||!output)))throw Error('Usage: count OUTPUT | apply PLAN APPROVED_SHA OUTPUT | restore PLAN APPROVED_SHA OUTPUT');
const directory=resolve(mode==='count'?input:output);
mkdirSync(directory,{mode:0o700});
const write=(name:string,value:string)=>writeFileSync(join(directory,name),value,{flag:'wx',mode:0o600});
function query(sql:string):unknown{
 for(const key of ['PGHOST','PGPORT','PGDATABASE','PGUSER'])if(!process.env[key])throw Error('EXPLICIT_DATABASE_CUSTODY_REQUIRED');
 if(!/^[0-9]+$/.test(process.env.PGPORT!))throw Error('EXPLICIT_DATABASE_CUSTODY_REQUIRED');
 write('operation.sql',sql);
 // PG connection custody is supplied by the operator, never a key/URL argv.
 const child=spawnSync('psql',['-X','-q','-A','-t','-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:20000,maxBuffer:16*1024*1024,env:{NODE_ENV:'production',PATH:process.env.PATH,LANG:'C.UTF-8',PGHOST:process.env.PGHOST,PGPORT:process.env.PGPORT,PGDATABASE:process.env.PGDATABASE,PGUSER:process.env.PGUSER,PGPASSWORD:process.env.PGPASSWORD,PGPASSFILE:process.env.PGPASSFILE??'/dev/null',PGSSLMODE:process.env.PGSSLMODE??'require',PGCONNECT_TIMEOUT:'5'}});
 write('stdout.private',child.stdout??'');write('stderr.private',child.stderr??'');
 if(child.error||child.signal||child.status!==0)throw Error('DATABASE_OPERATION_FAILED');
 return JSON.parse(child.stdout.trim());
}
try{
 if(mode==='count'){
  const observed=query(countSql) as {readyMealCount:number;meals:Meal[]};
  write('count.private.json',JSON.stringify({readyMealCount:observed.readyMealCount,limit:500}));
  if(observed.readyMealCount>500)throw Error('MEAL_LIMIT_SCOPE_REQUIRED');
  const meals=observed.meals;
  const plan=planRecompute(meals);const sha=digest(plan);
  write('plan.private.json',JSON.stringify(plan));
  const changes=plan.meals.flatMap(m=>m.changes);
  const table=plan.meals.flatMap(m=>m.changes.map(c=>({item:c.id,name:m.before.items.find(r=>r.item.id===c.id)!.item.name,gramsBefore:m.before.items.find(r=>r.item.id===c.id)!.item.portion_grams,gramsAfter:c.grams,before:c.before,after:c.after,energyDelta:c.after.calories==null||c.before.calories==null?null:Math.abs(Number(c.after.calories)-Number(c.before.calories))})));
  const largest=[...table].sort((a,b)=>(b.energyDelta??-1)-(a.energyDelta??-1)).slice(0,5);
  const samples=[...new Set([/espresso/i,/coffee/i,/cola/i,/wine|beer|whisk|rum|vodka|cocktail/i].flatMap(pattern=>table.filter(r=>pattern.test(String(r.name))).slice(0,1)).concat(largest))].slice(0,5);
  write('report.private.json',JSON.stringify({sha,meals:plan.meals.length,items:changes.length,excluded:plan.excluded,largest,samples,allChanges:table},null,2));
  console.log(JSON.stringify({phase:'COUNT_ONLY',planSha256:sha,meals:plan.meals.length,items:changes.length,report:'report.private.json'}));
 }else{
  const stat=lstatSync(input);if(!stat.isFile()||stat.isSymbolicLink()||stat.mode%512!==0o600||stat.uid!==process.getuid?.()||stat.nlink!==1||stat.size>8*1024*1024)throw Error('PRIVATE_PLAN_REQUIRED');
  const plan=JSON.parse(readFileSync(input,'utf8')) as Plan;
  if(digest(plan)!==approval)throw Error('APPROVAL_HASH_MISMATCH');
  const readback=query(mutationSql(plan,mode==='restore'));
  write('readback.private.json',JSON.stringify(readback));
  write('RESULT.json',JSON.stringify({phase:mode,planSha256:approval,committed:true,meals:plan.meals.length}));
  console.log(JSON.stringify({phase:mode,committed:true,meals:plan.meals.length}));
 }
}catch{
 write('FAILED.json',JSON.stringify({pass:false,phase:mode,commitState:mode==='count'?'READ_ONLY':'UNKNOWN_INSPECT_PRIVATE_LOGS_NO_AUTO_RETRY'}));
 console.error('DRINK_RECOMPUTE_FAILED: inspect owned private output; no automatic retry.');process.exitCode=1;
}
