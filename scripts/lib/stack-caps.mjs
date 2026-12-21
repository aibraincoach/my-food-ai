import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import{spawnSync}from'node:child_process';
export function assertStackParentCaps(){
 const affinity=fs.readFileSync('/proc/self/status','utf8').match(/^Cpus_allowed_list:\s*(.*)$/m)?.[1].trim();
 if(affinity!=='0-1'||os.getPriority()!==19)throw Error('Capped stack requires parent taskset 0,1 and nice 19.');
}
/** Observe all current descendants, including rootless container init and conmon. */
function pidAlive(pid){try{process.kill(pid,0);return true;}catch{return false;}}
export function recordStackCaps(state,{stage,containers,output}){
 const fixturePids=(state.pids??[]).filter(pidAlive);
 const roots=new Set([process.pid,...fixturePids]);
 const pgPid=Number(fs.readFileSync(path.join(state.pg,'postmaster.pid'),'utf8').split('\n')[0]);if(!pgPid)throw Error('Postgres PID missing');roots.add(pgPid);
 for(const name of containers){
  const result=spawnSync('podman',['inspect',name],{encoding:'utf8',timeout:5000});if(result.status!==0)throw Error('Owned container inspection failed');
  const entry=JSON.parse(result.stdout)[0];if(!entry.State?.Running||!entry.State.Pid||!entry.ConmonPidFile)throw Error('Container PID provenance missing');
  roots.add(Number(entry.State.Pid));const conmon=Number(fs.readFileSync(entry.ConmonPidFile,'utf8').trim());if(!conmon)throw Error('Conmon PID missing');roots.add(conmon);
 }
 const snapshot=new Map();
 for(const name of fs.readdirSync('/proc').filter(name=>/^\d+$/.test(name))){
  try{const stat=fs.readFileSync('/proc/'+name+'/stat','utf8'),fields=stat.slice(stat.lastIndexOf(')')+2).split(' ');snapshot.set(Number(name),{ppid:Number(fields[1])});}catch{/* An unrelated process may exit during this snapshot. */}
 }
 let added=true;while(added){added=false;for(const[pid,row]of snapshot)if(roots.has(row.ppid)&&!roots.has(pid)){roots.add(pid);added=true;}}
 const processes=[];
 for(const pid of roots){
  try{
   const status=fs.readFileSync('/proc/'+pid+'/status','utf8'),affinity=status.match(/^Cpus_allowed_list:\s*(.*)$/m)?.[1].trim(),nice=os.getPriority(pid);
   const taskset=spawnSync('taskset',['-pc',String(pid)],{encoding:'utf8',timeout:2000});
   processes.push({pid,ppid:snapshot.get(pid)?.ppid??null,name:status.match(/^Name:\s*(.*)$/m)?.[1].trim(),affinity,nice,taskset:taskset.stdout.trim(),pass:affinity==='0-1'&&nice===19&&taskset.status===0});
  }catch{processes.push({pid,pass:false,error:'Owned process disappeared or its cap could not be read'});}
 }
 const record={stage,at:new Date().toISOString(),pass:processes.every(p=>p.pass),processes};
 const prior=fs.existsSync(output)?JSON.parse(fs.readFileSync(output,'utf8')):{stages:[]};prior.stages.push(record);fs.writeFileSync(output,JSON.stringify(prior,null,2)+'\n',{mode:0o600});
 if(!record.pass)throw Error('Stack CPU/nice cap was not proved; stopping before migration/test.');
}
