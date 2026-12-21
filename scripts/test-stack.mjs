import {assertStackParentCaps,recordStackCaps} from './lib/stack-caps.mjs';
import{migrationOrder}from'./lib/migration-order.mjs';
// A disposable PostgreSQL + GoTrue + PostgREST stack and scripted providers.
// Requires PostgreSQL 17 CLI tools and Podman; binds only to loopback.
import{spawn,spawnSync}from'node:child_process';
import{mkdirSync,existsSync,readFileSync,writeFileSync,readdirSync,openSync,closeSync}from'node:fs';
import{randomBytes,createHmac,createHash}from'node:crypto';
import path from'node:path';
const capped=process.env.TEST_STACK_CAPS==='1',postgresOnly=process.env.TEST_STACK_POSTGRES_ONLY==='1';
if(capped&&process.argv[2]!=='down')assertStackParentCaps();
if(postgresOnly&&!capped&&process.argv[2]!=='down')throw Error('Postgres-only proof requires verified inherited caps.');
const envOutput=process.env.TEST_ENV_FILE||'.env.test.local';
const root=process.cwd(),dir=path.resolve(process.env.TEST_STACK_DIR||'uploads/test-stack'),stateFile=path.join(dir,'state.json');
const pgBin=process.env.PG_BIN||'/usr/pgsql-17/bin',dbPort=Number(process.env.TEST_PG_PORT||55449),basePort=Number(process.env.TEST_PORT_BASE||60260);
const securePasswordChange=process.env.MFA_STACK_SECURE_PW==='1';
const confirmationOn=process.env.MFA_STACK_CONFIRM==='1';
const anonymousOn=process.env.MFA_STACK_ANONYMOUS==='1';
const emailTemplates=process.env.MFA_STACK_EMAIL_TEMPLATES==='1';
if(emailTemplates&&!confirmationOn)throw Error('Email template proof requires MFA_STACK_CONFIRM=1');
const names=postgresOnly?{}:{...(confirmationOn?{mail:'mfa-test-mail-'+basePort}:{}),auth:'mfa-test-auth-'+basePort,rest:'mfa-test-rest-'+basePort};
function run(cmd,args,options={}){const r=spawnSync(cmd,args,{encoding:'utf8',...options});if(r.error||r.status!==0){mkdirSync(dir,{recursive:true});writeFileSync(path.join(dir,'failure.log'),String(r.stderr||r.error));throw Error(`${path.basename(cmd)} failed; inspect ${dir} logs.`);}return r.stdout?.trim();}
function save(state){writeFileSync(stateFile,JSON.stringify(state,null,2),{mode:0o600});}
function stop(){if(!existsSync(stateFile))return;const state=JSON.parse(readFileSync(stateFile));if(state.stopped)return;for(const pid of state.pids??[])try{const command=readFileSync(`/proc/${pid}/cmdline`,'utf8'),environment=readFileSync(`/proc/${pid}/environ`,'utf8');if(command.includes('tests/fixtures/local-')&&environment.split('\0').includes('TEST_STORAGE_DIR='+path.join(dir,'objects')))process.kill(pid,'SIGTERM');}catch{}for(const name of Object.values(state.names??{}))spawnSync('podman',['rm','-f',name],{stdio:'ignore'});if(state.pg)spawnSync(path.join(state.pgBin,'pg_ctl'),['-D',state.pg,'-m','fast','stop'],{stdio:'ignore'});state.stopped=true;save(state);console.log('Disposable test stack stopped.');}
if(process.argv[2]==='down'){stop();process.exit(0);}
if(existsSync(stateFile)&&!JSON.parse(readFileSync(stateFile)).stopped)throw Error('This test stack already exists. Stop it with npm run test:stack -- down first.');
if(existsSync(envOutput))throw Error('Preserve the existing test environment; choose a new TEST_ENV_FILE.');
mkdirSync(dir,{recursive:true});const pg=path.join(dir,'pg');if(existsSync(pg))throw Error('Use a fresh TEST_STACK_DIR; preserved database files are never silently reset.');
const secret=randomBytes(32).toString('hex'),db=`postgres://postgres@127.0.0.1:${dbPort}/postgres?sslmode=disable`,gateway=`http://127.0.0.1:${basePort+6}`;
const state={pg,pgBin,names,pids:[],stopped:false};save(state);
const sql=text=>run('psql',['-X','-qAt','--dbname',db,'-v','ON_ERROR_STOP=1'],{input:text});
const env={MFA_TEST_DISPOSABLE:'1',APP_URL:`http://${confirmationOn?'localhost':'127.0.0.1'}:${basePort}`,NEXT_PUBLIC_SUPABASE_URL:gateway,SUPABASE_DB_URL:db,TEST_SQL_DATABASE_URL:db,MODEL_API_KEY:'local-scripted-key',MODEL_API_BASE_URL:`http://127.0.0.1:${basePort+5}/v1`,FDC_API_KEY:'local-fixture-key',TEST_FDC_FIXTURE_URL:`http://127.0.0.1:${basePort+5}`,TEST_MODEL_PORT:String(basePort+5),TEST_GATEWAY_PORT:String(basePort+6),TEST_REST_PORT:String(basePort+7),TEST_AUTH_PORT:String(basePort+8),TEST_JWT_SECRET:secret,TEST_STORAGE_DIR:path.join(dir,'objects'),ALLOW_SHARED_DB_TESTS:'1'};
if(emailTemplates)env.TEST_AUTH_TEMPLATES_PORT=String(basePort+11);
function jwt(role){const b=x=>Buffer.from(JSON.stringify(x)).toString('base64url');const data=b({alg:'HS256',typ:'JWT'})+'.'+b({role,iss:'supabase',iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+86400});return data+'.'+createHmac('sha256',secret).update(data).digest('base64url');}
function container(name,image,values){
 if(capped)values={...values,GOMEMLIMIT:'96MiB',GOMAXPROCS:'1'};
 const file=path.join(dir,name+'.env');writeFileSync(file,Object.entries(values).map(([k,v])=>`${k}=${v}`).join('\n'),{mode:0o600});
 const entry=[],command=[];
 if(capped){
  const launcher=process.env.TEST_CAPPED_ENTRY,sha=process.env.TEST_CAPPED_ENTRY_SHA256;
  if(!launcher||!path.isAbsolute(launcher)||!sha)throw Error('Pinned container launcher missing');
  const bytes=readFileSync(launcher);if(createHash('sha256').update(bytes).digest('hex')!==sha)throw Error('Container launcher SHA256 mismatch');
  const copy=path.join(dir,name+'.entry');writeFileSync(copy,bytes,{mode:0o555,flag:'wx'});
  const config=JSON.parse(run('podman',['image','inspect',image,'--format','{{json .Config}}']));
  const original=[...(config.Entrypoint??[]),...(config.Cmd??[])];
  const expected=image==='docker.io/supabase/gotrue:v2.197.0'?['auth']:image==='docker.io/postgrest/postgrest:v14.18'?['postgrest']:image==='docker.io/axllent/mailpit:v1.29.2'?['/mailpit']:null;
  if(!expected||JSON.stringify(original)!==JSON.stringify(expected))throw Error('Image command differs from reviewed command');
  const executable={auth:'/usr/local/bin/auth',postgrest:'/usr/bin/postgrest','/mailpit':'/mailpit'}[original[0]];
  command.push(executable,...original);
  entry.push('--volume',copy+':/mfa-capped-entry:ro,Z','--entrypoint','/mfa-capped-entry');
 }
 run('podman',['create',...entry,...(capped?['--memory=192m','--pids-limit=96']:[]),'--network','host','--name',name,'--env-file',file,image,...command]);
 if(capped){const config=JSON.parse(run('podman',['inspect',name]))[0].Config;if(JSON.stringify(config.Cmd)!==JSON.stringify(command)||JSON.stringify(config.Entrypoint)!==JSON.stringify(['/mfa-capped-entry']))throw Error('Created container command does not match pinned launcher arguments');}
 run('podman',['start',name]);
}
async function ready(url){for(let i=0;i<100;i++){try{const r=await fetch(url);if(r.ok)return;}catch{}await new Promise(resolve=>setTimeout(resolve,100));}throw Error('Local service did not become ready.');}
function background(script,extra={}){const fd=openSync(path.join(dir,path.basename(script)+'.log'),'a');const child=spawn(process.execPath,[script],{cwd:root,env:{...process.env,...env,...extra},stdio:['ignore',fd,fd],detached:false});closeSync(fd);state.pids.push(child.pid);save(state);return child;}
function liveFixturePids(){state.pids=(state.pids??[]).filter(pid=>{try{process.kill(pid,0);return true;}catch{return false;}});save(state);return state.pids;}
try{
if(postgresOnly){
 const template=process.env.TEST_STACK_TEMPLATE;
 if(!template||!path.resolve(template).startsWith('/tmp/mfa-'))throw Error('Postgres-only needs an explicit owned pre-migration template.');
 const provenance=JSON.parse(readFileSync(path.join(path.dirname(template),'state.json'),'utf8'));
 if(provenance.pg!==template||!provenance.stopped||existsSync(path.join(template,'postmaster.pid')))throw Error('Template is not a stopped owned stack.');
 run('cp',['-a',template,pg]);
run(path.join(pgBin,'pg_ctl'),['-D',pg,'-l',path.join(dir,'postgres.log'),'-o',`-p ${dbPort} -h 127.0.0.1 -k ${dir}${capped?' -c shared_buffers=16MB -c max_parallel_workers=0 -c max_worker_processes=0 -c autovacuum=off':''}`,'start']);
 if(capped)recordStackCaps(state,{stage:'before-migrations',containers:[],output:path.resolve(process.env.TEST_CAP_CHECK||path.join(dir,'CAP-CHECK.json'))});
 const preflight=JSON.parse(sql("select json_build_object('authUsers',to_regclass('auth.users') is not null,'authUid',to_regprocedure('auth.uid()') is not null,'applicationEmpty',to_regclass('public.posts') is null and to_regclass('public.profiles') is null and to_regclass('public.item_nutrition') is null);"));
 if(!preflight.authUsers||!preflight.authUid)throw Error('Auth schema missing: move dependent tests to group B; no schema created.');
 if(!preflight.applicationEmpty||sql('select count(*) from auth.users;')!=='0')throw Error('Template contains application or account data.');
 writeFileSync(path.join(dir,'TEMPLATE-CHECK.json'),JSON.stringify({template,...preflight,authUserCount:0},null,2));
}else{
run(path.join(pgBin,'initdb'),['-D',pg,'-U','postgres','-A','trust','--no-locale','--encoding=UTF8']);
run(path.join(pgBin,'pg_ctl'),['-D',pg,'-l',path.join(dir,'postgres.log'),'-o',`-p ${dbPort} -h 127.0.0.1 -k ${dir}${capped?' -c shared_buffers=16MB -c max_parallel_workers=0 -c max_worker_processes=0 -c autovacuum=off':''}`,'start']);
sql('create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;create schema auth;');
// Match Supabase's JWT helper and default grants, before migrations tighten them.
sql(`create function auth.uid()returns uuid language sql stable as $$select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;
grant usage on schema auth,public to anon,authenticated,service_role;alter default privileges in schema public grant all on tables to anon,authenticated,service_role;alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
create schema storage;create table storage.buckets(id text primary key,name text,public boolean);create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner uuid,metadata jsonb,version text default gen_random_uuid()::text,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),last_accessed_at timestamptz);alter table storage.objects enable row level security;
create function storage.foldername(name text)returns text[]language sql immutable as $$select (string_to_array(name,'/'))[:array_length(string_to_array(name,'/'),1)-1]$$;
grant usage on schema storage to service_role;grant all on all tables in schema storage to service_role;create publication supabase_realtime;
create schema cron;create table cron.job_run_details(jobid bigint,runid bigint primary key,job_pid integer,database text,username text,command text,status text,return_message text,start_time timestamptz,end_time timestamptz);create function cron.schedule(text,text,text)returns bigint language sql as $$select 1::bigint$$;`);
}
if(sql('show server_encoding;')!=='UTF8')throw Error('Disposable database must use UTF8; choose a UTF8 template.');
if(!postgresOnly&&confirmationOn){
 container(names.mail,'docker.io/axllent/mailpit:v1.29.2',{MP_SMTP_BIND_ADDR:`127.0.0.1:${basePort+9}`,MP_UI_BIND_ADDR:`127.0.0.1:${basePort+10}`});
 env.TEST_MAILPIT_URL=`http://127.0.0.1:${basePort+10}`;
 await ready(env.TEST_MAILPIT_URL+'/api/v1/info');
}
const templateSettings={};
if(emailTemplates){
 const subjects=JSON.parse(readFileSync('supabase/templates/subjects.json','utf8'));
 for(const flow of ['confirmation','recovery']){if(typeof subjects[flow]!=='string'||!subjects[flow].trim()||/[\r\n]/.test(subjects[flow]))throw Error('Invalid local auth email subject');}
 background('tests/fixtures/local-auth-templates.mjs');
 const origin=`http://127.0.0.1:${env.TEST_AUTH_TEMPLATES_PORT}`;
 await ready(origin+'/confirmation.html');await ready(origin+'/recovery.html');
 Object.assign(templateSettings,{GOTRUE_MAILER_TEMPLATES_CONFIRMATION:origin+'/confirmation.html',GOTRUE_MAILER_TEMPLATES_RECOVERY:origin+'/recovery.html',GOTRUE_MAILER_SUBJECTS_CONFIRMATION:subjects.confirmation,GOTRUE_MAILER_SUBJECTS_RECOVERY:subjects.recovery});
}
if(!postgresOnly){
container(names.auth,'docker.io/supabase/gotrue:v2.197.0',{GOTRUE_API_HOST:'127.0.0.1',GOTRUE_API_PORT:basePort+8,API_EXTERNAL_URL:gateway,GOTRUE_SITE_URL:env.APP_URL,GOTRUE_DB_DRIVER:'postgres',GOTRUE_DB_DATABASE_URL:db+'&search_path=auth,public',GOTRUE_DB_MIGRATIONS_PATH:'/usr/local/etc/auth/migrations',GOTRUE_JWT_SECRET:secret,GOTRUE_JWT_AUD:'authenticated',GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',GOTRUE_JWT_ADMIN_ROLES:'service_role',GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED:anonymousOn?'true':'false',GOTRUE_MAILER_AUTOCONFIRM:confirmationOn?'false':'true',...templateSettings,...(confirmationOn?{GOTRUE_MAILER_URLPATHS_CONFIRMATION:'/auth/v1/verify',GOTRUE_MAILER_URLPATHS_RECOVERY:'/auth/v1/verify',GOTRUE_SMTP_HOST:'127.0.0.1',GOTRUE_SMTP_PORT:basePort+9,GOTRUE_SMTP_ADMIN_EMAIL:'auth@local.test',GOTRUE_SMTP_SENDER_NAME:'Disposable Auth',GOTRUE_SMTP_MAX_FREQUENCY:'0s',GOTRUE_RATE_LIMIT_EMAIL_SENT:'100',GOTRUE_URI_ALLOW_LIST:env.APP_URL+'/auth/callback,'+env.APP_URL+'/auth/password-reset'}:{}),GOTRUE_DISABLE_SIGNUP:'false',...(securePasswordChange?{GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION:'true'}:{})});
await ready(`http://127.0.0.1:${basePort+8}/health`);
if(capped)recordStackCaps(state,{stage:'before-migrations',containers:[...(confirmationOn?[names.mail]:[]),names.auth],output:path.resolve(process.env.TEST_CAP_CHECK||path.join(dir,'CAP-CHECK.json'))});
}
for(const name of migrationOrder(readdirSync('supabase/migrations'))){
 // Managed scheduler operations are rehearsed separately on real pg_cron.
 if(['0024_worker_wake.sql','0098_hourly_model_call_retention.sql'].includes(name))continue;
 if(name==='0055_approximation_once.sql'){
  // Replay the historical activation on this empty disposable database before
  // 0081 removes its rollout machinery. This is not a deployed-reader claim.
  sql("update public.nutrition_provenance_format set compact=true,reader_floor=repeat('0',40) where id;");
 }
 sql(readFileSync('supabase/migrations/'+name,'utf8'));
}
if(!postgresOnly){
container(names.rest,'docker.io/postgrest/postgrest:v14.18',{PGRST_DB_URI:db,PGRST_DB_SCHEMAS:'public',PGRST_DB_ANON_ROLE:'anon',PGRST_JWT_SECRET:secret,PGRST_SERVER_HOST:'127.0.0.1',PGRST_SERVER_PORT:basePort+7});
env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=jwt('anon');env.SUPABASE_SECRET_KEY=jwt('service_role');
background('tests/fixtures/local-gateway.mjs');background('tests/fixtures/local-model.mjs');
await ready(`http://127.0.0.1:${env.TEST_MODEL_PORT}/__calls`);
await ready(gateway+'/auth/v1/health');
await ready(`http://127.0.0.1:${basePort+7}/`);
liveFixturePids();
if(capped)recordStackCaps(state,{stage:'before-test-fixtures',containers:Object.values(names),output:path.resolve(process.env.TEST_CAP_CHECK||path.join(dir,'CAP-CHECK.json'))});
for(const i of[1,2]){const email=`local-test-${i}@example.com`,password=randomBytes(20).toString('hex'),headers={Authorization:'Bearer '+env.SUPABASE_SECRET_KEY,apikey:env.SUPABASE_SECRET_KEY,'Content-Type':'application/json'};const r=await fetch(gateway+'/auth/v1/admin/users',{method:'POST',headers,body:JSON.stringify({email,password,email_confirm:true})});if(!r.ok)throw Error('Disposable user creation failed.');const user=await r.json();const profile=await fetch(gateway+'/rest/v1/profiles',{method:'POST',headers,body:JSON.stringify({id:user.id,handle:'local_test_'+i})});if(!profile.ok)throw Error('Disposable profile creation failed.');const prefix=i===1?'TEST_USER':'TEST_USER2';env[prefix+'_EMAIL']=email;env[prefix+'_PASSWORD']=password;}
}
writeFileSync(envOutput,Object.entries(env).map(([k,v])=>`${k}=${v}`).join('\n')+'\n',{mode:0o600});
console.log(postgresOnly?'Postgres-only migration replay ready; no Auth/REST/fixture service or account started.':'Disposable backend ready. Build/start the app using .env.test.local, then run npm test. See docs/testing.md.');
}catch(error){console.error(error.message);stop();process.exitCode=1;}
