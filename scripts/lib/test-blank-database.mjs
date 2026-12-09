import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';

// Create only a generated database on the explicitly disposable loopback server.
// Never reuse an inherited database name or a production connection.
export function provisionBlankPhotoDatabase(environment=process.env){
 if(environment.MFA_TEST_DISPOSABLE!=='1')throw new Error('Disposable test stack marker required');
 const url=new URL(environment.TEST_SQL_DATABASE_URL??environment.SUPABASE_DB_URL);
 if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.pathname!=='/postgres')throw new Error('Owned loopback PostgreSQL required');
 const name='mfa_photo_mirror_'+process.pid+'_'+randomUUID().replaceAll('-','').slice(0,12);
 const env={...environment,PGHOST:url.hostname.replace(/^\[|\]$/g,''),PGPORT:url.port||'5432',PGDATABASE:'postgres',PGUSER:decodeURIComponent(url.username),PGPASSWORD:decodeURIComponent(url.password),PGSSLMODE:'disable',PGCONNECT_TIMEOUT:'3',LANG:'C.UTF-8'};
 const sql=input=>{
  const result=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1'],{env,input,encoding:'utf8',timeout:10000});
  // Do not include a connection URL, password or raw subprocess command in errors.
  if(result.status!==0||result.error)throw new Error('Disposable photo database operation failed');
 };
 try{sql('create database "'+name+'" template template0 encoding \'UTF8\';');}
 catch(error){
  try{sql('drop database if exists "'+name+'" with (force);');}
  catch{throw new Error('Disposable photo database creation and cleanup failed');}
  throw error;
 }
 let removed=false;
 const cleanup=()=>{if(removed)return;sql('drop database "'+name+'" with (force);');removed=true;};
 url.pathname='/'+name;
 return {url:url.href,cleanup};
}
