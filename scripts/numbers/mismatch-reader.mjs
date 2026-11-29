import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {privateDir} from './study-io.mjs';
import {once} from 'node:events';

export const GUARD = `begin isolation level repeatable read read only;
set local statement_timeout = '5s';
set local lock_timeout = '1s';
do $$ begin
 if current_setting('transaction_read_only') <> 'on' then raise exception 'detector requires read only'; end if;
 begin
  update public.posts set id=id where false;
  raise exception 'detector write-refusal check failed';
 exception when read_only_sql_transaction then null;
 end;
end $$;
select json_build_object('read_only',current_setting('transaction_read_only'),'isolation',current_setting('transaction_isolation'),'statement_timeout',current_setting('statement_timeout'),'lock_timeout',current_setting('lock_timeout'));`;

export function childEnvironment(databaseUrl) {
 const u=new URL(databaseUrl);
 if(!['postgres:','postgresql:'].includes(u.protocol))throw Error('invalid_database_url');
 return {PATH:process.env.PATH,HOME:process.env.HOME,PGHOST:u.hostname,PGPORT:u.port||'5432',PGDATABASE:decodeURIComponent(u.pathname.slice(1)),PGUSER:decodeURIComponent(u.username),PGPASSWORD:decodeURIComponent(u.password),PGSSLMODE:u.searchParams.get('sslmode')||(['127.0.0.1','localhost','[::1]'].includes(u.hostname)?'disable':'require'),PGCONNECT_TIMEOUT:'5',PGOPTIONS:'-c default_transaction_read_only=on -c statement_timeout=5000 -c lock_timeout=1000'};
}

// One psql process owns the transaction. Each awaited request must finish before the next is sent.
export function connect(databaseUrl) {
 const child=spawn('psql',['-XqAt','-v','ON_ERROR_STOP=1'],{env:childEnvironment(databaseUrl),stdio:['pipe','pipe','pipe']});
 let buffer='',pending=null,failure=null,sqlstate=null;const closed=once(child,'close');closed.catch(()=>{});
 const fail=code=>{failure=Object.assign(Error(code),{sqlstate});if(pending){clearTimeout(pending.timer);pending.reject(failure);pending=null;}};
 child.on('error',()=>fail('psql_spawn_failed'));
 child.stdin.on('error',()=>fail('psql_stdin_failed'));
 child.stderr.on('data',b=>{const match=String(b).match(/ERROR:\s+([A-Z0-9]{5})\b/);if(match)sqlstate=match[1];});
 child.on('close',code=>{if(code!==0||pending)fail('psql_failed');});
 child.stdout.on('data',b=>{buffer+=b;let at;while((at=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,at).replace(/\r$/,'');buffer=buffer.slice(at+1);if(!pending)continue;if(line===pending.marker){const p=pending;pending=null;clearTimeout(p.timer);p.resolve(p.lines);}else if(line)pending.lines.push(line);}});
 const query=sql=>new Promise((resolve,reject)=>{if(failure)return reject(failure);if(pending)return reject(Error('parallel_query_refused'));const marker='mfa_'+randomUUID().replaceAll('-','');const timer=setTimeout(()=>{fail('psql_deadline');child.kill();},8000);pending={marker,lines:[],resolve,reject,timer};child.stdin.write('\\set VERBOSITY sqlstate\n'+sql+'\n\\echo '+marker+'\n');});
 return {query,abort:()=>child.kill(),finish:async()=>{child.stdin.end('\\q\n');const [code]=await closed;if(code!==0)throw failure??Error('psql_failed');}};
}

export function pageSql(template,kind,cursor) {
 if(!['meal','saved'].includes(kind)||(cursor!==null&&(cursor.length!==2||cursor.some(x=>!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x)))))throw Error('invalid_cursor');
 return template.replaceAll(":'kind'","'"+kind+"'").replaceAll(":'last_user'",cursor===null?'NULL':"'"+cursor[0]+"'").replaceAll(":'last_id'",cursor===null?'NULL':"'"+cursor[1]+"'");
}

export async function readRecords({databaseUrl,out,template=readFileSync(new URL('./23-records.sql',import.meta.url),'utf8'),onPage=()=>{},open=connect}) {
 if(!out)throw Error('database_read_requires_private_out');
 out=privateDir(out);if(readdirSync(out).length)throw Error('output_not_empty');
 writeFileSync(out+'/attempt.json',JSON.stringify({at:new Date().toISOString(),oneConnection:true,noRetry:true})+'\n',{flag:'wx',mode:0o600});
 let client;const rows=[],pages=[];
 try{
  client=open(databaseUrl);const guard=JSON.parse((await client.query(GUARD))[0]);
  if(guard.read_only!=='on'||guard.isolation!=='repeatable read'||guard.statement_timeout!=='5s'||guard.lock_timeout!=='1s')throw Error('bounds_not_verified');
  for(const kind of ['meal','saved']){
   let cursor=null;
   for(let index=0;;index++){
    const started=performance.now(),result=await client.query(pageSql(template,kind,cursor));
    if(result.length!==1)throw Error('invalid_page');
    const page=JSON.parse(result[0]);
    if(page.kind!==kind||!Number.isInteger(page.count)||page.count<0||page.count>200||!Array.isArray(page.rows))throw Error('invalid_page');
    const timing={kind,index,posts:page.count,foods:page.rows.length,elapsed_ms:performance.now()-started};pages.push(timing);await onPage(timing);
    if(page.count===0){if(page.rows.length||page.cursor!==null)throw Error('invalid_empty_page');break;}
    if(!Array.isArray(page.cursor)||page.cursor.length!==2||page.cursor.some(x=>typeof x!=='string')||(cursor!==null&&page.cursor.join('|')<=cursor.join('|')))throw Error('cursor_not_advancing');
    pageSql(template,kind,page.cursor);cursor=page.cursor;
    if(page.rows.some(r=>r.row?.kind!==kind||!Array.isArray(r.order)||r.order.length!==3||r.order.slice(0,2).some(x=>typeof x!=='string')||!Number.isFinite(r.order[2])))throw Error('invalid_row_order');rows.push(...page.rows);
   }
  }
  await client.query('commit;');await client.finish();
  // Preserve the old global order across both kinds, including tied ranking scores.
  rows.sort((a,b)=>a.row.kind.localeCompare(b.row.kind)||a.order[0].localeCompare(b.order[0])||a.order[1].localeCompare(b.order[1])||a.order[2]-b.order[2]);
  return {rows:rows.map(r=>r.row),pages,guard};
 }catch(error){client?.abort();writeFileSync(out+'/failure.json',JSON.stringify({status:'HOLD',code:error.message.match(/^[a-z_]+$/)?.[0]??'read_failed',sqlstate:error.sqlstate??null,noRetry:true}),{mode:0o600});throw Error('detector_read_HOLD');}
}
