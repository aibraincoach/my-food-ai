import {isRetriable} from '../src/lib/worker/errors.ts';
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFileSync} from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),cache=new Map(),loaded=[];
function load(file){file=path.resolve(file);if(cache.has(file))return cache.get(file);loaded.push(path.relative(root,file));if(file.endsWith('.json'))return JSON.parse(readFileSync(file,'utf8'));const exports={};cache.set(file,exports);vm.runInNewContext(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,{exports,URL,require(name){assert.ok(name.startsWith('.'),'pure graph has no environment/SMTP/provider packages');const next=path.resolve(path.dirname(file),name);return load(path.extname(next)?next:next+'.ts');}});return exports;}
const mail=load(root+'/src/lib/reports/mail.ts'),core=load(root+'/src/lib/worker/report-mail-core.ts');
test('production wrapper retains explicit false verification and late configuration closure',()=>{const source=readFileSync(root+'/src/lib/worker/jobs/report_mail.ts','utf8');assert.match(source,/const SAME_AUTH_SENDER_VERIFIED=false/);assert.match(source,/createReportMailJob\(\(\)=>reportMailConfig\(process.env,SAME_AUTH_SENDER_VERIFIED\),smtpTransport,SITE_URL\)/);let reads=0;const sourceConfig=Object.defineProperty({},'REPORT_MAIL_SMTP_HOST',{get(){reads++;throw Error()}});assert.equal(mail.reportMailConfig(sourceConfig,false).state,'not_configured');assert.equal(reads,0);});
test('actual pure graph retains accepted/pre-handoff/post-handoff delivery classification',async()=>{const config={state:'configured',config:{host:'example.invalid',port:25,secure:false,user:'synthetic',password:'synthetic',from:'from@example.invalid',to:'to@example.invalid'}},dto={subject:'synthetic',text:'synthetic',messageId:'synthetic'};assert.equal(await mail.deliverReport(config,dto,async()=> 'accepted'),'accepted');assert.equal(await mail.deliverReport(config,dto,async()=>{throw Error()}),'definitely_not_accepted');assert.equal(await mail.deliverReport(config,dto,async(_c,_m,handoff)=>{handoff();throw Error()}),'delivery_unknown');});
test('actual sanitizer keeps unknown vs zero and strips synthetic address/control text',()=>{const dto=mail.reportMail('14680000-0000-4000-8000-000000000101','14680000-0000-4000-8000-000000000011',[{kind:'numbers',reason:'high',note:'person@example.invalid\r\nEND',snapshot:{total:{calories:null,protein_g:0},items:[{name:'Rice',calories:null,protein_g:0}]}}],'https://example.invalid');assert.ok(dto.text.includes('kcal unknown'));assert.ok(dto.text.includes('protein 0g'));assert.ok(dto.text.includes('[address removed]'));assert.ok(!dto.text.includes('person@example.invalid'));assert.ok(!dto.text.includes('\r'));});
test('factory rejects a non-mail job before configuration or any RPC access',async()=>{let reads=0;const handler=core.createReportMailJob(()=>{reads++;throw Error()},async()=>{throw Error()},'https://example.invalid');const admin=new Proxy({},{get(){reads++;throw Error()}});await assert.rejects(handler(admin,{id:'synthetic',post_id:'analysis',payload:{}}),/Invalid report mail job/);assert.equal(reads,0);});
test('controlled factory runtime import graph excludes env SMTP dispatcher and providers',()=>{assert.ok(loaded.includes('src/lib/worker/report-mail-core.ts'));assert.ok(loaded.includes('src/lib/reports/mail.ts'));assert.ok(loaded.includes('src/lib/reports/contract.ts'));assert.ok(loaded.every(f=>['src/lib/worker/report-mail-core.ts','src/lib/worker/io-error.ts','src/lib/reports/mail.ts','src/lib/reports/contract.ts','src/lib/brand.json'].includes(f)));});

test('pre-claim RPC failures retain canonical HTTP and transport retry classification without sending',async()=>{
 for(const [status,error,retriable] of [[503,{message:'private'},true],[429,{message:'private'},true],[400,{message:'private'},false],[403,{message:'private'},false],[0,{message:'TypeError: fetch failed',details:'ECONNRESET'},true],[undefined,{cause:{name:'TimeoutError'}},true]]){
  let sends=0;const handler=core.createReportMailJob(()=>({state:'not_configured'}),async()=>{sends++;throw Error('Unexpected send');},'https://example.invalid');
  const admin={rpc:async()=>({data:null,error,status})};
  await assert.rejects(handler(admin,{id:'job',post_id:null,payload:{outboxId:'outbox'}}),failure=>{assert.equal(isRetriable(failure),retriable);assert.equal(failure.message,'Report mail claim failed');return true;});
  assert.equal(sends,0);
 }
});

test('mail-off not_configured finishes the worker job without SMTP, without throwing, and a second cron tick does not send again',async()=>{
 let sends=0;let begins=0;
 const admin={async rpc(name,args){
  if(name==='begin_meal_report_mail'){begins++;assert.equal(args.p_configured,false);return {data:null,error:null,status:200};}
  throw Error('finish_meal_report_mail must not run when mail is off');
 }};
 const handler=core.createReportMailJob(()=>({state:'not_configured'}),async()=>{sends++;throw Error('Unexpected send');},'https://example.invalid');
 const job={id:'job',post_id:null,payload:{outboxId:'14680000-0000-4000-8000-000000000101'}};
 await handler(admin,job);
 await handler(admin,job);
 assert.equal(sends,0);assert.equal(begins,2);
});

test('transient claim recovery and lost completion acknowledgement never duplicate the provider send',async()=>{
 let claimCalls=0,sends=0,finished=false;
 const admin={async rpc(name){
  if(name==='begin_meal_report_mail'){claimCalls++;if(claimCalls===1)return {data:null,error:{message:'Unavailable'},status:503};if(finished)return {data:null,error:null,status:200};return {data:{id:'14680000-0000-4000-8000-000000000101',postId:'14680000-0000-4000-8000-000000000011',token:'token',reports:[{kind:'numbers',reason:'high',snapshot:{items:[]}}]},error:null,status:200};}
  assert.equal(name,'finish_meal_report_mail');finished=true;return {data:null,error:{message:'Lost ACK'},status:503};
 }};
 const config={state:'configured',config:{host:'example.invalid',port:25,secure:false,user:'synthetic',password:'synthetic',from:'from@example.invalid',to:'to@example.invalid'}};
 const handler=core.createReportMailJob(()=>config,async()=>{sends++;return 'accepted';},'https://example.invalid');const job={id:'job',post_id:null,payload:{outboxId:'outbox'}};
 await assert.rejects(handler(admin,job),error=>isRetriable(error));assert.equal(sends,0);
 await assert.rejects(handler(admin,job),error=>isRetriable(error));assert.equal(sends,1);
 await handler(admin,job);assert.equal(sends,1);assert.equal(claimCalls,3);
});
