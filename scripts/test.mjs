// The complete suite includes SQL/HTTP/worker integration tests. Never let
// its global worker lease, fixture writes or scripted providers reach live data.
import {existsSync,readdirSync} from 'node:fs';
import {spawn,spawnSync} from 'node:child_process';
import {provisionBlankPhotoDatabase} from './lib/test-blank-database.mjs';
if(process.versions.node.split('.')[0]!=='24'){console.error(`Tests run on Node 24, the version the live app uses. This is ${process.version}. See docs/testing.md.`);process.exit(1);}
const envFile=process.env.TEST_ENV_FILE||'.env.test.local';
if(existsSync(envFile))process.loadEnvFile(envFile);
const loopback=new Set(['localhost','127.0.0.1','[::1]']);
for(const key of ['APP_URL','NEXT_PUBLIC_SUPABASE_URL','SUPABASE_DB_URL','MODEL_API_BASE_URL','TEST_FDC_FIXTURE_URL']){
 let local=false;try{local=loopback.has(new URL(process.env[key]).hostname);}catch{}
 if(!local){console.error(`npm test requires a disposable local ${key}; configure ${envFile}. See docs/testing.md.`);process.exit(1);}
}
if(process.env.MFA_TEST_DISPOSABLE!=='1'){
 console.error('npm test requires MFA_TEST_DISPOSABLE=1 for the isolated test stack. See docs/testing.md.');process.exit(1);
}
const health=spawnSync(process.execPath,['scripts/lib/require-test-app-health.mjs'],{stdio:'inherit',env:process.env});
if(health.status!==0)process.exit(health.status??1);
const messages=spawnSync(process.execPath,['scripts/check-i18n.mjs'],{stdio:'inherit'});
if(messages.status!==0)process.exit(messages.status??1);
const directory=process.argv.includes('--db')?'tests/db':'tests';
const named=process.argv.slice(2).filter(arg=>arg.endsWith('.test.mjs'));
const files=named.length?named:readdirSync(directory).filter(name=>name.endsWith('.test.mjs')).sort().map(name=>directory+'/'+name);
let blankPhoto;
if(directory==='tests/db'){
 try{blankPhoto=provisionBlankPhotoDatabase();}
 catch{console.error('Could not create the disposable blank photo database.');process.exit(1);}
}
const cleanup=()=>{try{blankPhoto?.cleanup();}catch{console.error('Could not remove the disposable blank photo database.');process.exitCode=1;}};
process.once('exit',cleanup);
const child=spawn(process.execPath,['--import','./scripts/lib/server-only.mjs','--import','./tests/fixtures/local-providers.mjs','--import','tsx','--test','--test-concurrency=1',...files],{stdio:'inherit',env:{...process.env,ALLOW_SHARED_DB_TESTS:'1',...(blankPhoto?{PHOTO_MIRROR_TEST_DB_URL:blankPhoto.url}:{})}});
child.once('error',()=>{console.error('The test runner could not start.');process.exitCode=1;});
child.once('close',(code,signal)=>{process.exitCode=code??(signal?1:0);cleanup();});
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>child.kill(signal));
