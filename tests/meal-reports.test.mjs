import test from 'node:test';import assert from 'node:assert/strict';
import {parseMealReport,retryDelivery,deliveryAfterFailure,numberReasons,downFeedbackReasons} from '../src/lib/reports/contract.ts';
import {reportMailConfig,reportMail,deliverReport,REPORT_MAIL_FIELDS} from '../src/lib/reports/mail.ts';
const a='10000000-0000-4000-8000-000000000001',b='10000000-0000-4000-8000-000000000002';
const report={requestId:a,modelCommentId:b,fingerprint:'a'.repeat(32),kind:'numbers',targetItemId:null,reason:'high',note:'🍷'.repeat(280)};
test('actual API parser admits owner report vocabulary, Unicode boundary and explicit Skip; refuses caller snapshots/identity/recipient',()=>{
 assert.deepEqual(parseMealReport(report),report);
 for(const reason of numberReasons)assert.ok(parseMealReport({...report,reason,targetItemId:b}));
 for(const reason of downFeedbackReasons)assert.ok(parseMealReport({...report,kind:'down',reason}));
 assert.equal(parseMealReport({...report,kind:'down',reason:'none'}),null,'retired empty down reason');
 for(const bad of [{...report,note:'🍷'.repeat(281)},{...report,note:null},{...report,kind:'down',targetItemId:b},{...report,targetItemId:'foreign'},{...report,reason:'too_slow'},{...report,fingerprint:'x'},{...report,userId:a},{...report,recipient:'secret'},{...report,numbers:{calories:0}}])assert.equal(parseMealReport(bad),null);
});
const fields={REPORT_MAIL_SMTP_HOST:'smtp.invalid',REPORT_MAIL_SMTP_PORT:'465',REPORT_MAIL_SMTP_SECURE:'true',REPORT_MAIL_SMTP_USER:'synthetic',REPORT_MAIL_SMTP_PASSWORD:'synthetic-secret',REPORT_MAIL_FROM:'sender@example.invalid',RT_REPORT_EMAIL:'recipient@example.invalid'};
test('same-auth custody is required; only seven explicit fields; injection and missing configuration stay disabled',()=>{
 assert.equal(REPORT_MAIL_FIELDS.length,7);assert.equal(reportMailConfig(fields).state,'not_configured');assert.equal(reportMailConfig(fields,true).state,'configured');
 for(const field of REPORT_MAIL_FIELDS)assert.equal(reportMailConfig({...fields,[field]:undefined},true).state,'not_configured');
 for(const [field,value] of [['RT_REPORT_EMAIL','a@example.invalid\r\nBcc:x@example.invalid'],['REPORT_MAIL_FROM','Name <a@example.invalid>'],['REPORT_MAIL_SMTP_PORT','0'],['REPORT_MAIL_SMTP_PORT','65536'],['REPORT_MAIL_SMTP_SECURE','yes']])assert.equal(reportMailConfig({...fields,[field]:value},true).state,'not_configured');
});
const mail=()=>reportMail(a,b,[{kind:'down',reason:'wrong_numbers',note:'private@example.invalid\r\nBcc: nope',user_id:'PRIVATE_PERSON',snapshot:{items:[{name:'Food',calories:null,protein_g:0,carbs_g:12,fat_g:3,photo:'SECRET_PHOTO'}],analysis_duration_ms:null,session:'SECRET_SESSION'}}],'https://app.example.invalid');
test('whitelisted bounded email preserves unknown versus zero and strips identities/media/headers',()=>{
 const m=mail();assert.match(m.text,/kcal unknown, protein 0g/);assert.doesNotMatch(JSON.stringify(m),/PRIVATE_PERSON|SECRET_PHOTO|SECRET_SESSION|private@example/);assert.ok(m.text.endsWith(`/admin/meal-reports?post=${b}`));
 assert.equal(m.messageId,mail().messageId);assert.equal(m.messageId,reportMail(a,b,[{reason:'high'}],'https://different.example.invalid').messageId);assert.throws(()=>reportMail(a,b,[],'https://app.example.invalid'));assert.throws(()=>reportMail(a,b,[{}],'https://user:secret@app.example.invalid'));
 const long=reportMail(a,b,Array(100).fill({note:'x'.repeat(10000),snapshot:{items:Array(100).fill({name:'x'.repeat(10000)})}}),'https://app.example.invalid');assert.ok(long.text.length<=12000);assert.ok(long.text.endsWith(`/admin/meal-reports?post=${b}`)); assert.match(mail().subject,/Thumbs down: wrong_numbers/);
});
test('report mail lists every chosen down reason',()=>{
 const body=reportMail(a,b,[{kind:'down',reason:'too_slow',reasons:['too_slow','wrong_food','confusing'],note:'',snapshot:{items:[]}}],'https://app.example.invalid');
 assert.match(body.text,/too_slow, wrong_food, confusing/);
});
test('disabled adapter never calls SMTP; accepted and definite failure stay distinct from unknown after handoff',async()=>{
 let calls=0;assert.equal(await deliverReport({state:'not_configured'},mail(),async()=>{calls++;return'accepted';}),'not_configured');assert.equal(calls,0);
 const config=reportMailConfig(fields,true);
 assert.equal(await deliverReport(config,mail(),async()=>{throw Error('synthetic secret');}),'definitely_not_accepted');
 assert.equal(await deliverReport(config,mail(),async(_c,_m,handoff)=>{handoff();throw Error('synthetic secret');}),'delivery_unknown');
 for(const outcome of ['accepted','definitely_not_accepted','delivery_unknown'])assert.equal(await deliverReport(config,mail(),async()=>outcome),outcome);
 assert.equal(deliveryAfterFailure(true),'delivery_unknown');
 for(const count of [1,2])assert.equal(retryDelivery('definitely_not_accepted',count),true);
 for(const outcome of ['accepted','delivery_unknown'])for(const count of [1,2,3])assert.equal(retryDelivery(outcome,count),false);
 assert.equal(retryDelivery('definitely_not_accepted',3),false);
});

test('disabled custody gate reads no credential fields; enabled validation reads only the selected names',()=>{
 const reads=[];const source=new Proxy(fields,{get(target,key){reads.push(key);return target[key];}});
 assert.equal(reportMailConfig(source).state,'not_configured');assert.deepEqual(reads,[]);
 assert.equal(reportMailConfig(source,true).state,'configured');assert.deepEqual(reads,[...REPORT_MAIL_FIELDS]);
});
