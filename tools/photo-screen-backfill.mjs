import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

// #1689 operator: `status` prints counts only (read-only). `start` queues the
// first backfill chunk; the worker then runs one paced chunk at a time.
// Nobody looks at photos: neither command reads a path, caption or image.
const STATUS = `begin read only;set local statement_timeout='5s';
select json_build_object('counts',public.photo_screen_backfill_counts(),
 'last',(select payload->'result' from public.jobs where kind='photo_screen_backfill' and payload ? 'result'
  order by finished_at desc nulls first,created_at desc limit 1));
rollback;`;
const START = `begin;set local statement_timeout='5s';set local lock_timeout='1s';
select json_build_object('queued',public.enqueue_photo_screen_backfill(null,'{}'::jsonb,true,0));
commit;`;

function psql(sql, readOnly) {
  let db;
  try { db=new URL(process.env.SUPABASE_DB_URL); } catch { throw Error('Missing database configuration'); }
  if (!['postgres:','postgresql:'].includes(db.protocol)) throw Error('Expected a Postgres database URL');
  const result=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1'],{
    env:{PATH:process.env.PATH,PGHOST:db.hostname,PGPORT:db.port==='6543'?'5432':db.port||'5432',PGUSER:decodeURIComponent(db.username),
      PGPASSWORD:decodeURIComponent(db.password),PGDATABASE:db.pathname.slice(1),PGSSLMODE:process.env.PGSSLMODE??'require',
      PGCONNECT_TIMEOUT:'5',PGAPPNAME:'mfa-photo-screen-backfill',...(readOnly?{PGOPTIONS:'-c default_transaction_read_only=on'}:{})},
    input:sql,encoding:'utf8',timeout:15000,killSignal:'SIGKILL',maxBuffer:16384,
  });
  if (result.status!==0) throw Error('Backfill database call failed');
  return JSON.parse(result.stdout.trim().split('\n').at(-1));
}

export function run(command, call=psql) {
  if (command==='status') return call(STATUS,true);
  if (command==='start') return call(START,false);
  throw Error('Usage: photo-screen-backfill.mjs status|start');
}

if (process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(run(process.argv[2]))); }
  catch (error) { console.error(error instanceof Error?error.message:'Backfill command failed'); process.exitCode=1; }
}
