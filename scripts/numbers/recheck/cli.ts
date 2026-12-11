import {spawnSync} from 'node:child_process';
import {mkdirSync,writeFileSync,readFileSync,lstatSync,realpathSync} from 'node:fs';
import {resolve,join,dirname,basename,sep} from 'node:path';
import {snapshotSql,assessmentSql,buildRepairs,projectedSnapshot,mutationSql,report,digest,type Snapshot,type Assessment,type Repair} from './service';
const [mode,directory,input,sha]=process.argv.slice(2);
if(!['scan','run','restore'].includes(mode)||!directory||(mode==='restore'&&(!input||!sha)))throw Error('Usage: scan|run NEW_PRIVATE_OUTPUT | restore NEW_PRIVATE_OUTPUT PLAN PLAN_SHA');
const selected=resolve(directory),out=join(realpathSync(dirname(selected)),basename(selected));
const repo=realpathSync(new URL('../../../',import.meta.url));
if(out===repo||out.startsWith(repo+sep))throw Error('PRIVATE_OUTPUT_MUST_BE_OUTSIDE_REPOSITORY');
mkdirSync(out,{mode:0o700});
const write=(name:string,value:unknown)=>writeFileSync(join(out,name),typeof value==='string'?value:JSON.stringify(value),{flag:'wx',mode:0o600});
const start=performance.now();let operation=0,writing=false;
const failureCodes=new Set(['WHOLE_BUDGET','EXPLICIT_DATABASE_REQUIRED','PRIVATE_PLAN_REQUIRED','PLAN_SHA_MISMATCH','POPULATION_LIMIT_NO_ASSESSMENT','POPULATION_LIMIT','REPAIR_LIMIT','SQL_DELIMITER','INVALID_CANONICAL_VALUE','TRANSPORT_START_FAILED','DATABASE_OPERATION_UNKNOWN','INVALID_DATABASE_RESPONSE','OUTPUT_WRITE_FAILED']);
function sql(text:string,mutating=false):unknown{
 if(performance.now()-start>75000)throw Error('WHOLE_BUDGET');
 for(const k of ['PGHOST','PGPORT','PGDATABASE','PGUSER'])if(!process.env[k])throw Error('EXPLICIT_DATABASE_REQUIRED');
 const index=String(++operation);write(index+'.sql.private',text);
 const priorWriting=writing;if(mutating)writing=true;
 const result=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1'],{input:text,encoding:'utf8',timeout:Math.min(15000,90000-(performance.now()-start)),maxBuffer:32*1024*1024,env:{NODE_ENV:'production',PATH:process.env.PATH,LANG:'C.UTF-8',PGHOST:process.env.PGHOST,PGPORT:process.env.PGPORT,PGDATABASE:process.env.PGDATABASE,PGUSER:process.env.PGUSER,PGPASSWORD:process.env.PGPASSWORD,PGPASSFILE:process.env.PGPASSFILE??'/dev/null',PGSSLMODE:process.env.PGSSLMODE??'require',PGCONNECT_TIMEOUT:'5'}});
 const startCode=result.error&&'code' in result.error?result.error.code:undefined;
 if(result.error&&(startCode==='ENOENT'||startCode==='EACCES')){writing=priorWriting;throw Error('TRANSPORT_START_FAILED');}
 write(index+'.stdout.private',result.stdout??'');write(index+'.stderr.private',result.stderr??'');
 if(result.error||result.signal||result.status!==0)throw Error('DATABASE_OPERATION_UNKNOWN');
 try{return JSON.parse(result.stdout.trim());}catch{throw Error('INVALID_DATABASE_RESPONSE');}
}
const assess=(snapshot:Snapshot)=>sql('begin read only;set local statement_timeout=\'10s\';'+assessmentSql(snapshot)+'commit;') as Assessment;
try{
 if(mode==='restore'){
  const stat=lstatSync(input);if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||(stat.mode&0o777)!==0o600||stat.uid!==process.getuid?.()||stat.size>16*1024*1024)throw Error('PRIVATE_PLAN_REQUIRED');
  const plan=JSON.parse(readFileSync(input,'utf8')) as Repair[];
  if(digest(plan)!==sha)throw Error('PLAN_SHA_MISMATCH');
  const readback=sql(mutationSql(plan,true),true);write('restore-readback.private.json',readback);
  write('RESULT.json',{restored:true,repairs:plan.length,modelCalls:0});
 }else{
  const snapshot=sql(snapshotSql) as Snapshot;write('snapshot.private.json',snapshot);
  if(snapshot.counts.posts+snapshot.counts.saved>2000)throw Error('POPULATION_LIMIT_NO_ASSESSMENT');
  const before=assess(snapshot);write('assessment.private.json',before);
  let repairs=buildRepairs(snapshot,before);
  // PostgreSQL judges the proposed after-state before any write. A repair that
  // still fails or cannot be judged is never published.
  let projected=projectedSnapshot(snapshot,repairs),after=assess(projected);
  repairs=repairs.filter(r=>!after.flags.some(f=>f.entity==='meal:'+r.before.post.id)&&!after.unknown.includes('meal:'+r.before.post.id));
  projected=projectedSnapshot(snapshot,repairs);after=assess(projected);
  write('repair-plan.private.json',repairs);write('restore-plan-sha.json',{sha256:digest(repairs)});
  if(mode==='run'&&repairs.length){const live=sql(mutationSql(repairs),true);write('readback.private.json',live);}
  const fixed=mode==='run'?repairs.flatMap(r=>['meal:'+r.before.post.id,...(r.refreshSaved?r.after.saved.map(s=>'saved:'+s.id):[])]):[];
  const result=report(snapshot,before,mode==='run'?after:before,fixed);
  write('RESULT.json',{...result,mode,proposedRepairs:repairs.length,elapsedMs:performance.now()-start});console.log(JSON.stringify(result));
 }
}catch(error){
 const errorCode=error instanceof Error&&failureCodes.has(error.message)?error.message:'OPERATION_FAILED';
 try{write('FAILED.json',{pass:false,phase:mode,commitState:writing?'UNKNOWN_INSPECT_PRIVATE_CAPTURE_NO_RETRY':'NO_WRITES',errorCode,elapsedMs:performance.now()-start});}catch{/* Keep exclusive private artifacts; do not emit raw errors. */}
 console.error('NUMBER_RECHECK_FAILED: '+errorCode+'; inspect private capture; no automatic retry.');process.exitCode=1;
}
