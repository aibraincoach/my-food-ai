import {createHash} from 'node:crypto';
import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import ts from'typescript';
import{failureFromResponse}from'../src/lib/posts/capture-failure.ts';import{captureEnglish}from'./fixtures/capture-wording.mjs';
const CAPTURE_ROUTE_FAILURES=JSON.parse(fs.readFileSync(new URL('./fixtures/capture-route-codes.json',import.meta.url)));
test('all26 known route/helper errors retain their exact English through the persisted code boundary',()=>{
 assert.equal(Object.keys(CAPTURE_ROUTE_FAILURES).length,26);
 for(const[line,code]of Object.entries(CAPTURE_ROUTE_FAILURES)){
  const f=failureFromResponse({message_code:code});assert.equal(f.code,code);assert.equal(captureEnglish(f.code),line);assert.equal(JSON.stringify(f).includes(line),false);
 }
});
test('unknown and missing response codes use the neutral registered message',()=>{
 for(const value of['New database detail','toString','__proto__',null])assert.deepEqual(failureFromResponse({message_code:value}),{code:'unknownFailure'});
 assert.equal(captureEnglish(failureFromResponse(null).code),'Something went wrong. Try again.');
});
const root=new URL('../',import.meta.url),sourceFiles=[];
function files(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=new URL(e.name+(e.isDirectory()?'/':''),dir);if(e.isDirectory())files(p);else if(e.name==='route.ts'&&!/\/api\/(agent|jobs|health)(\/|\.)/.test(p.pathname))sourceFiles.push(p);}}
files(new URL('src/app/api/',root));
test('all app route response literals omit error fields; codes exist in both dictionaries',()=>{
 const dictionaries=['en','ja'].map(locale=>JSON.parse(fs.readFileSync(new URL('messages/'+locale+'.json',root))));let coded=0;
 for(const file of sourceFiles){const source=fs.readFileSync(file,'utf8'),ast=ts.createSourceFile(file.pathname,source,ts.ScriptTarget.Latest,true);
  function payload(n){if(ts.isConditionalExpression(n)){payload(n.whenTrue);payload(n.whenFalse);return;}if(!ts.isObjectLiteralExpression(n))return;
   for(const p of n.properties){if(!ts.isPropertyAssignment(p))continue;const name=p.name.getText(ast).replaceAll(/['"]/g,'');assert.notEqual(name,'error',file.pathname+': raw error response');if(name==='message_code'){coded++;if(ts.isStringLiteralLike(p.initializer))for(const dictionary of dictionaries)assert.ok(Object.hasOwn(dictionary.api,p.initializer.text)||Object.hasOwn(dictionary.capture,p.initializer.text),file.pathname+': '+p.initializer.text);}}
  }
  function visit(n){if(ts.isCallExpression(n)&&/^(NextResponse|Response)\.json$/.test(n.expression.getText(ast))&&n.arguments[0])payload(n.arguments[0]);ts.forEachChild(n,visit);}visit(ast);
 }
 assert.equal(coded,281,'previous280 plus explicitly admitted retry saved-copy resolution refusal at POSTsite5; all previous sites remain pinned');
});
test('no production sentence-to-code classifier survives',()=>{
 assert.equal(fs.existsSync(new URL('src/lib/posts/capture-route-failure.ts',root)),false);
 for(const file of sourceFiles)assert.equal(fs.readFileSync(file,'utf8').includes('captureRouteMessageCode'),false);
});

function responseSites(file){
 const source=fs.readFileSync(file,'utf8'),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true),calls=[],methods=new Map();
 function visit(n,method=null){
  if(ts.isFunctionDeclaration(n)&&n.name&&['GET','POST','PATCH','PUT','DELETE'].includes(n.name.text))method=n.name.text;
  if((ts.isCallExpression(n)&&/^(NextResponse|Response)\.json$/.test(n.expression.getText(ast)))||(ts.isNewExpression(n)&&n.expression.getText(ast)==='Response')){
   calls.push(n);if(method){if(!methods.has(method))methods.set(method,[]);methods.get(method).push(n);}
  }
  ts.forEachChild(n,child=>visit(child,method));
 }
 visit(ast);return{ast,calls,methods};
}
test('every approved route error site renders its pinned English, including atomic-zone refusals',()=>{
const golden=JSON.parse(fs.readFileSync(new URL('./fixtures/app-route-english.json',import.meta.url))),en=JSON.parse(fs.readFileSync(new URL('../messages/en.json',import.meta.url)));let direct=0,unknown=[];
for(const file of new Set(golden.rows.map(r=>r.file))){const {ast,calls,methods}=responseSites(file);
 function vals(n){if(!n)return[];if(ts.isStringLiteralLike(n))return[en.api[n.text]??en.capture[n.text]??n.text];if(ts.isConditionalExpression(n))return[...vals(n.whenTrue),...vals(n.whenFalse)];if(ts.isObjectLiteralExpression(n))return n.properties.flatMap(p=>ts.isPropertyAssignment(p)&&p.name.getText(ast)==='message_code'?vals(p.initializer):[]);return[];}
 if(golden.atomicZoneApproval.files.includes(file)){const actual=calls.flatMap((call,site)=>vals(call.arguments?.[0]).length?[site]:[]);assert.deepEqual(actual,golden.rows.filter(r=>r.file===file).map(r=>r.site),file+': every current literal error site must be pinned');}
 for(const r of golden.rows.filter(r=>r.file===file)){const n=(r.method?methods.get(r.method):calls)?.[r.site],lines=vals(n?.arguments?.[0]);const diagnosticFallback=(file==='src/app/api/posts/[id]/media/route.ts'&&r.site===7);
 if(diagnosticFallback){assert.deepEqual(lines,['Something went wrong. Try again.',...r.english],file+': unknown SDK exceptions retain the former classifier neutral output');direct++;}
 else if(file==='src/app/api/posts/[id]/media/route.ts'&&r.site===12){
  assert.equal(n.arguments[0].getText(ast),"{message_code:error.code==='PT409'?'lastFoodPhotoRemovalRefused':'route_0c82f1c92275'}");
  assert.deepEqual(lines,[en.api.lastFoodPhotoRemovalRefused,...r.english]);
  assert.equal(en.api.lastFoodPhotoRemovalRefused,'Keep at least one food photo.');
  const ja=JSON.parse(fs.readFileSync(new URL('../messages/ja.json',import.meta.url)));assert.equal(ja.api.lastFoodPhotoRemovalRefused,'食事の写真を少なくとも1枚残してください。');
  direct++;
 }
 else if(JSON.stringify(lines)===JSON.stringify(r.english))direct++;else unknown.push({...r,now:lines,expr:n?.arguments?.[0]?.getText(ast)});}
}assert.equal(golden.rows.length,238);assert.deepEqual(unknown,[]);assert.equal(direct,238);
});


test('four added collection error sites retain their explicit method, status, code and English contracts',()=>{
 const admitted=JSON.parse(fs.readFileSync(new URL('./fixtures/app-route-english.json',import.meta.url))).collectionPaginationUpdate.sites;
 const en=JSON.parse(fs.readFileSync(new URL('../messages/en.json',import.meta.url)));
 assert.equal(admitted.length,4);assert.equal(new Set(admitted.map(r=>[r.file,r.method,r.site].join(':'))).size,4);
 for(const r of admitted){
  const {ast,methods}=responseSites(r.file),call=methods.get(r.method)?.[r.site];assert.ok(call,r.file+': '+r.method+' '+r.site);
  const code=call.arguments[0].properties.find(p=>ts.isPropertyAssignment(p)&&p.name.getText(ast)==='message_code');
  assert.ok(code&&ts.isStringLiteralLike(code.initializer));assert.equal(code.initializer.text,r.code);
  const status=call.arguments[1].properties.find(p=>ts.isPropertyAssignment(p)&&p.name.getText(ast)==='status');assert.equal(Number(status.initializer.getText(ast)),r.status);
  assert.deepEqual([en.api[r.code]??en.capture[r.code]],r.english);
 }
});

test('two dual avatar RPC refusals keep explicit method,status,code and English',()=>{
 const sites=JSON.parse(fs.readFileSync(new URL('./fixtures/app-route-english.json',import.meta.url))).avatarDualUpdate.sites;
 const en=JSON.parse(fs.readFileSync(new URL('../messages/en.json',import.meta.url)));assert.equal(sites.length,2);
 for(const site of sites){const {ast,methods}=responseSites(site.file),call=methods.get(site.method)[site.site];const payload=call.arguments[0].properties.find(p=>p.name.getText(ast)==='message_code');assert.equal(payload.initializer.text,site.code);assert.equal(Number(call.arguments[1].properties.find(p=>p.name.getText(ast)==='status').initializer.getText(ast)),site.status);assert.deepEqual([en.api[site.code]],site.english);}
});

test('saved-copy retry admission preserves all237 old sites and pins the sole new code/status and existing EN/JA',()=>{
 const golden=JSON.parse(fs.readFileSync(new URL('./fixtures/app-route-english.json',import.meta.url))),admitted=golden.savedCopyResolutionUpdate,en=JSON.parse(fs.readFileSync(new URL('../messages/en.json',import.meta.url))),ja=JSON.parse(fs.readFileSync(new URL('../messages/ja.json',import.meta.url)));
 assert.equal(admitted.previousRowsSha256,'e258653bede58a4eaf17d42ed02a4789073693f4f1cd943837fd23c921ba7a00');
 assert.equal(admitted.site.file,'src/app/api/posts/[id]/retry/route.ts');assert.equal(admitted.site.method,'POST');assert.equal(admitted.site.site,5);assert.equal(admitted.site.status,503);assert.equal(admitted.site.code,'copySaveFailed');
 assert.deepEqual(admitted.site.english,['The copy could not be confirmed. Your selection is kept.']);assert.equal(admitted.site.japanese,'コピーを確認できませんでした。選択内容は保持されています。');
 assert.deepEqual(admitted.shifted.map(r=>[r.previousSite,r.site]),[[5,6],[6,7]]);
 const previous=golden.rows.filter(r=>!(r.file===admitted.site.file&&r.site===admitted.site.site)).map(row=>{const shifted=admitted.shifted.find(r=>r.file===row.file&&r.site===row.site);return shifted?{...row,site:shifted.previousSite}:row;});
 assert.equal(previous.length,237);assert.equal(createHash('sha256').update(JSON.stringify(previous)).digest('hex'),admitted.previousRowsSha256,'all preexisting golden rows are retained exactly after undoing the two admitted site shifts');
 for(const row of [admitted.site,...admitted.shifted]){const {ast,methods}=responseSites(row.file),call=methods.get(row.method)?.[row.site];assert.ok(call);const payload=call.arguments[0].properties.find(p=>ts.isPropertyAssignment(p)&&p.name.getText(ast)==='message_code'),status=call.arguments[1].properties.find(p=>ts.isPropertyAssignment(p)&&p.name.getText(ast)==='status');assert.ok(payload&&ts.isStringLiteralLike(payload.initializer));assert.equal(payload.initializer.text,row.code);assert.equal(Number(status.initializer.getText(ast)),row.status);assert.deepEqual([en.api[row.code]??en.capture[row.code]],row.english);}
 assert.equal(ja.api.copySaveFailed??ja.capture.copySaveFailed,admitted.site.japanese);
});
