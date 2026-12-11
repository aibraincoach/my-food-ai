import {spawnSync} from 'node:child_process';
import {mkdirSync,writeFileSync,readFileSync,lstatSync} from 'node:fs';
import {isAbsolute,join,resolve} from 'node:path';
import {planRecompute,digest,countPageSql,pageReceipt,mutationSql,type Plan,type Meal} from './service';

const [mode,input,approval,output]=process.argv.slice(2);
if(!['count','apply','restore'].includes(mode)||!input||(mode!=='count'&&(!approval||!output))){
 console.error('DRINK_RECOMPUTE_FAILED: INVALID_ARGUMENTS');
 process.exit(1);
}
if(!isAbsolute(mode==='count'?input:output)||(mode!=='count'&&!isAbsolute(input))){
 console.error('DRINK_RECOMPUTE_FAILED: ABSOLUTE_PRIVATE_PATH_REQUIRED');
 process.exit(1);
}
const directory=resolve(mode==='count'?input:output);
try{mkdirSync(directory,{mode:0o700});}
catch{
 console.error('DRINK_RECOMPUTE_FAILED: OUTPUT_DIRECTORY_UNAVAILABLE');
 process.exit(1);
}
let transportInvoked=false;
const write=(name:string,value:string)=>{
 try{writeFileSync(join(directory,name),value,{flag:'wx',mode:0o600});}
 catch{throw Error('OUTPUT_WRITE_FAILED');}
};
const failureCodes=new Set([
 'EXPLICIT_DATABASE_CUSTODY_REQUIRED','PRIVATE_PLAN_REQUIRED','APPROVAL_HASH_MISMATCH',
 'CHANGE_LIMIT','MEAL_LIMIT','MEAL_LIMIT_SCOPE_REQUIRED','INVALID_NUTRITION','INTAKE_MEMBERSHIP_CHANGED','INVALID_PAGE','INVALID_PAGE_RESPONSE',
 'INVALID_PLAN','INVALID_PLAN_JSON','INVALID_CANONICAL_VALUE','SQL_DELIMITER_COLLISION',
 'DATABASE_OPERATION_FAILED','TRANSPORT_START_FAILED','INVALID_DATABASE_RESPONSE','OUTPUT_WRITE_FAILED',
]);
function failureCode(error:unknown):string{
 return error instanceof Error&&failureCodes.has(error.message)?error.message:'OPERATION_FAILED';
}
function query(sql:string):unknown{
 for(const key of ['PGHOST','PGPORT','PGDATABASE','PGUSER'])if(!process.env[key])throw Error('EXPLICIT_DATABASE_CUSTODY_REQUIRED');
 if(!/^[0-9]+$/.test(process.env.PGPORT!))throw Error('EXPLICIT_DATABASE_CUSTODY_REQUIRED');
 write('operation.sql',sql);
 // Once psql may have started, a lost result is never safe to retry blindly.
 transportInvoked=true;
 // PG connection custody is supplied by the operator, never a key/URL argv.
 const child=spawnSync('psql',['-X','-q','-A','-t','-v','ON_ERROR_STOP=1'],{
  input:sql,encoding:'utf8',timeout:20000,maxBuffer:16*1024*1024,
  env:{NODE_ENV:'production',PATH:process.env.PATH,LANG:'C.UTF-8',PGHOST:process.env.PGHOST,
   PGPORT:process.env.PGPORT,PGDATABASE:process.env.PGDATABASE,PGUSER:process.env.PGUSER,
   PGPASSWORD:process.env.PGPASSWORD,PGPASSFILE:process.env.PGPASSFILE??'/dev/null',
   PGSSLMODE:process.env.PGSSLMODE??'require',PGCONNECT_TIMEOUT:'5'},
 });
 const startCode=child.error&&'code' in child.error&&typeof child.error.code==='string'?child.error.code:undefined;
 if(child.error&&startCode&&['ENOENT','EACCES'].includes(startCode)){
  transportInvoked=false;
  throw Error('TRANSPORT_START_FAILED');
 }
 write('stdout.private',child.stdout??'');
 write('stderr.private',child.stderr??'');
 if(child.error||child.signal||child.status!==0)throw Error('DATABASE_OPERATION_FAILED');
 try{return JSON.parse(child.stdout.trim());}
 catch{throw Error('INVALID_DATABASE_RESPONSE');}
}
try{
 if(mode==='count'){
  const after=approval&&approval!=='-'?approval:null;
  const limit=output===undefined?500:Number(output);
  const observed=query(countPageSql(after,limit)) as {readyMealCount:number;meals:Meal[]};
  const meals=observed.meals;
  const page=pageReceipt(meals,after,limit);
  write('count.private.json',JSON.stringify({readyMealCount:observed.readyMealCount,page}));
  const plan=planRecompute(meals);plan.page=page;const sha=digest(plan);
  write('plan.private.json',JSON.stringify(plan));
  const changes=plan.meals.flatMap(m=>m.changes);
  const table=plan.meals.flatMap(m=>m.changes.map(c=>({item:c.id,name:m.before.items.find(r=>r.item.id===c.id)!.item.name,gramsBefore:m.before.items.find(r=>r.item.id===c.id)!.item.portion_grams,gramsAfter:c.grams,before:c.before,after:c.after,energyDelta:c.after.calories==null||c.before.calories==null?null:Math.abs(Number(c.after.calories)-Number(c.before.calories))})));
  const largest=[...table].sort((a,b)=>(b.energyDelta??-1)-(a.energyDelta??-1)).slice(0,5);
  const samples=[...new Set([/espresso/i,/coffee/i,/cola/i,/wine|beer|whisk|rum|vodka|cocktail/i].flatMap(pattern=>table.filter(r=>pattern.test(String(r.name))).slice(0,1)).concat(largest))].slice(0,5);
  write('report.private.json',JSON.stringify({sha,page,readyMealCount:observed.readyMealCount,meals:plan.meals.length,items:changes.length,excluded:plan.excluded,largest,samples,allChanges:table},null,2));
  console.log(JSON.stringify({phase:'COUNT_ONLY',planSha256:sha,page,meals:plan.meals.length,items:changes.length,report:'report.private.json'}));
 }else{
  let contents:string;
  try{
   const stat=lstatSync(input);
   if(!stat.isFile()||stat.isSymbolicLink()||(stat.mode&0o777)!==0o600||stat.uid!==process.getuid?.()||stat.nlink!==1||stat.size>8*1024*1024)throw Error('PRIVATE_PLAN_REQUIRED');
   contents=readFileSync(input,'utf8');
  }catch{throw Error('PRIVATE_PLAN_REQUIRED');}
  let plan:Plan;
  try{plan=JSON.parse(contents) as Plan;}
  catch{throw Error('INVALID_PLAN_JSON');}
  if(digest(plan)!==approval)throw Error('APPROVAL_HASH_MISMATCH');
  write('plan.private.json',contents);
  const readback=query(mutationSql(plan,mode==='restore'));
  write('readback.private.json',JSON.stringify(readback));
  write('RESULT.json',JSON.stringify({phase:mode,planSha256:approval,committed:true,meals:plan.meals.length,page:plan.page}));
  console.log(JSON.stringify({phase:mode,committed:true,meals:plan.meals.length,page:plan.page}));
 }
}catch(error){
 const code=failureCode(error);
 const commitState=mode==='count'?'READ_ONLY':transportInvoked?'UNKNOWN_INSPECT_PRIVATE_LOGS_NO_AUTO_RETRY':'BEFORE_TRANSPORT';
 try{write('FAILED.json',JSON.stringify({pass:false,phase:mode,commitState,errorCode:code}));}
 catch{/* Preserve exclusive output; never replace an existing artifact or leak a raw filesystem error. */}
 console.error('DRINK_RECOMPUTE_FAILED: '+code+'; inspect owned private output; no automatic retry.');
 process.exitCode=1;
}
