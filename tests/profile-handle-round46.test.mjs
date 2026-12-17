import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fixture,nodes,text} from './fixtures/profile-identity.mjs';
// Round 46 (#1621): the Handle field in Edit profile, drawn in state/design/round46.
const settle=async()=>{for(let i=0;i<4;i++)await new Promise(resolve=>setImmediate(resolve));};
const messages=locale=>JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));
const answer=(status,message_code)=>async()=>({ok:false,status,json:async()=>({message_code})});
const help=f=>text(f.find(n=>n.props.id==='profile-handle-help'));
const submit=f=>f.find(n=>n.type==='button'&&n.props.type==='submit');

for(const locale of ['en','ja'])test(locale+' handle field sits under Name with the existing label and help',()=>{
 const f=fixture({locale});f.open();
 const fields=nodes(f.render()).filter(n=>n.type==='label').map(n=>[n.props.htmlFor,text(n)]);
 assert.deepEqual(fields,[['profile-name',messages(locale).profile.name],['profile-handle',messages(locale).social.handle]]);
 assert.equal(f.handleInput().props.value,'RT');assert.equal(f.handleInput().props.maxLength,80);assert.equal(f.handleInput().props.autoComplete,'username');
 assert.equal(help(f),'HELP:'+locale,'The page passes auth.handleHelp');
});

test('the page passes auth.handleHelp and the guest flag from verified claims',()=>{
 const page=fs.readFileSync(new URL('../src/app/(tabs)/profile/page.tsx',import.meta.url),'utf8');
 assert.match(page,/getTranslations\('auth'\)/);assert.match(page,/handleHelp=\{ta\('handleHelp'\)\}/);
 assert.match(page,/supabase\.auth\.getClaims\(\)/);assert.match(page,/guest=Boolean\(claims\.error\)\|\|claims\.data\?\.claims\?\.is_anonymous===true/);assert.match(page,/guest=\{guest\}/);
});

test('a changed handle is saved through the handle route, then shown everywhere without a reload',async()=>{
 const f=fixture();f.open();f.typeHandle('ayu_tanaka');
 assert.equal(f.handleInput().props.value,'ayu_tanaka');
 f.submit();
 assert.equal(f.handleInput().props.disabled,true,'Field is locked while sending');assert.equal(submit(f).props.disabled,true);
 await settle();f.render();
 assert.deepEqual(f.calls.map(c=>[c.url,c.init.method,JSON.parse(c.init.body)]),[['/api/profile/handle','PATCH',{handle:'ayu_tanaka'}]],'An unchanged name is not resent');
 assert.equal(f.find(n=>n.type==='sheet').props.open,false);
 assert.ok(f.text().includes('@ayu_tanaka'));assert.ok(!f.text().includes('@RT'));
 assert.equal(f.refreshes(),1,'Server profile (counts links) refreshes in place');
 assert.equal(f.refreshedIdentity.length,1,'Cached own identity is dropped');
 assert.deepEqual(f.events.map(e=>[e.type,{...e.detail}]),[['profile-identity-changed',{handle:'ayu_tanaka'}]],'Own links and post headers update');
 f.server({handle:'ayu_tanaka'});f.open();assert.equal(f.handleInput().props.value,'ayu_tanaka');
});

test('name and handle changed together: handle first, then the name',async()=>{
 const f=fixture();f.open();f.type('Ayu T');f.typeHandle('ayu_t');f.submit();await settle();f.render();
 assert.deepEqual(f.calls.map(c=>c.url),['/api/profile/handle','/api/profile/display-name']);
 assert.ok(f.text().includes('Ayu T'));assert.ok(f.text().includes('@ayu_t'));
});

for(const locale of ['en','ja'])for(const [code,status] of [['handleTaken',409],['handleInvalid',400],['handleUnchanged',409]])
 test(`${locale} ${code}: error under the field, typed value kept, name not saved`,async()=>{
  const f=fixture({locale,respondHandle:answer(status,code)});f.open();f.type('New name');f.typeHandle('ayu');f.submit();await settle();f.render();
  assert.equal(help(f),messages(locale).api[code]);
  assert.equal(f.find(n=>n.props.id==='profile-handle-help').props.role,'alert');assert.equal(f.handleInput().props['aria-invalid'],true);
  assert.equal(f.handleInput().props.value,'ayu');assert.equal(f.find(n=>n.type==='sheet').props.open,true);
  assert.deepEqual(f.calls.map(c=>c.url),['/api/profile/handle']);assert.equal(f.refreshes(),0);assert.equal(f.events.length,0);
  f.typeHandle('ayu2');assert.equal(help(f),'HELP:'+locale,'Editing clears the answer');
 });

for(const locale of ['en','ja'])for(const [code,status] of [['handleSignedOut',401],['handleForbidden',403]])
 test(`${locale} ${code}: message under Save, help stays`,async()=>{
  const f=fixture({locale,respondHandle:answer(status,code)});f.open();f.typeHandle('ayu_tanaka');f.submit();await settle();f.render();
  const alerts=nodes(f.render()).filter(n=>n.props.role==='alert').map(text);
  assert.deepEqual(alerts,[messages(locale).api[code]]);assert.equal(help(f),'HELP:'+locale);assert.equal(f.handleInput().props.value,'ayu_tanaka');
 });

for(const respondHandle of [answer(503,'handleFailure'),answer(500,'somethingElse'),async()=>{throw Error('offline');},async()=>({ok:true,json:async()=>({})})])
 test('server failure or an unknown answer is a toast; the form keeps the value',async()=>{
  const f=fixture({respondHandle});f.open();f.typeHandle('ayu_tanaka');f.submit();await settle();f.render();
  const toast=nodes(f.render()).find(n=>n.type==='toast');
  assert.equal(toast?.props.text,messages('en').api.handleFailure);
  assert.equal(f.handleInput().props.value,'ayu_tanaka');assert.equal(help(f),'HELP:en');assert.equal(f.find(n=>n.type==='sheet').props.open,true);
  assert.equal(f.handleInput().props.disabled,false);
 });

// Perplexity (525712c8): a 200 without a handle may still have changed it, so
// own links and post headers are told to reload, with no handle to assume.
test('a 200 without a handle tells own links to reload',async()=>{
 const f=fixture({respondHandle:async()=>({ok:true,json:async()=>({})})});f.open();f.typeHandle('ayu_tanaka');f.submit();await settle();
 assert.deepEqual(f.events.map(e=>[e.type,{...e.detail}]),[['profile-identity-changed',{}]]);
});

test('an empty or over-long handle is refused before sending',async()=>{
 for(const value of ['','   ','x'.repeat(81)]){
  const f=fixture();f.open();f.typeHandle(value);f.submit();await settle();f.render();
  assert.equal(f.calls.length,0);assert.equal(help(f),messages('en').api.handleInvalid);
 }
});

for(const locale of ['en','ja'])test(locale+' guests see their handle as text, not a field',async()=>{
 const f=fixture({locale,guest:true});f.open();
 assert.equal(f.handleInput(),undefined);
 assert.ok(f.text().includes(messages(locale).social.handle+'@RT'));
 f.type('Guest name');f.submit();await settle();
 assert.deepEqual(f.calls.map(c=>c.url),['/api/profile/display-name']);
});

test('a guest with no invented handle sees no handle field or null text',async()=>{
 const f=fixture({guest:true,initialHandle:null});f.open();
 assert.equal(f.handleInput(),undefined);
 assert.ok(!f.text().includes('@null'),'guest page showed @null');
 assert.ok(!f.text().includes('@'+''),'guest page showed an empty handle');
});

test('reopening resets an abandoned handle draft and its answer',async()=>{
 const f=fixture({respondHandle:answer(409,'handleTaken')});f.open();f.typeHandle('ayu');f.submit();await settle();
 f.find(n=>n.type==='sheet').props.onClose();f.open();
 assert.equal(f.handleInput().props.value,'RT');assert.equal(help(f),'HELP:en');
});

test('only existing message keys are used',()=>{
 const source=fs.readFileSync(new URL('../src/components/ProfileIdentity.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(source,/useTranslations\('auth'\)/,'auth namespace is not sent to the client');
 for(const key of ['handleInvalid','handleTaken','handleUnchanged','handleSignedOut','handleForbidden','handleFailure'])
  for(const locale of ['en','ja'])assert.equal(typeof messages(locale).api[key],'string');
});

test('Save is on only once a value differs (frame)',()=>{
 const f=fixture({initialName:'Ayu T'});f.open();assert.equal(submit(f).props.disabled,true);
 f.typeHandle('ayu_tanaka');assert.equal(submit(f).props.disabled,false);
 f.typeHandle('RT');assert.equal(submit(f).props.disabled,true);
 f.type('Ayu Tanaka');assert.equal(submit(f).props.disabled,false);
});

test('a whitespace-only handle edit is no change: a name-only save goes through (review H1)',async()=>{
 const f=fixture();f.open();f.typeHandle(' RT ');assert.equal(submit(f).props.disabled,true);
 f.type('Ray');f.submit();await settle();f.render();
 assert.deepEqual(f.calls.map(c=>c.url),['/api/profile/display-name']);assert.equal(f.find(n=>n.type==='sheet').props.open,false);
});

test('a saved handle refreshes the page even if the name then fails (review H2)',async()=>{
 const f=fixture({respond:async()=>({ok:false,json:async()=>({})})});f.open();f.type('Ayu T');f.typeHandle('ayu_t');f.submit();await settle();f.render();
 assert.deepEqual(f.calls.map(c=>c.url),['/api/profile/handle','/api/profile/display-name']);
 assert.equal(f.refreshes(),1,'Server links leave the old handle');assert.ok(f.text().includes('@ayu_t'));
 assert.ok(nodes(f.render()).some(n=>n.props.role==='alert'),'The name failure is shown');assert.equal(f.find(n=>n.type==='sheet').props.open,true);
});

test('a submit with nothing changed sends nothing (Perplexity, final head)',async()=>{
 const f=fixture({initialName:'Ayu T'});f.open();f.submit();await settle();f.render();
 assert.equal(f.calls.length,0);
});

test('the handle help is a polite live region until an error makes it one alert (Perplexity)',async()=>{
 const f=fixture();f.open();
 const quiet=f.find(n=>n.props?.id==='profile-handle-help');
 assert.equal(quiet.props['aria-live'],'polite');assert.equal(quiet.props.role,undefined);
 f.typeHandle('');f.submit();await settle();f.render();
 const loud=f.find(n=>n.props?.id==='profile-handle-help');
 assert.equal(loud.props.role,'alert');assert.equal(loud.props['aria-live'],undefined,'One announcement, not two');
});

test('an older 51-80 character name left as it is does not block a handle-only save',async()=>{
 const long='L'.repeat(60);
 const f=fixture({initialName:long});f.open();assert.equal(submit(f).props.disabled,true,'nothing changed yet');
 f.typeHandle('ayu_tanaka');assert.equal(submit(f).props.disabled,false);
 f.submit();await settle();f.render();
 assert.deepEqual(f.calls.map(c=>[c.url,JSON.parse(c.init.body)]),[['/api/profile/handle',{handle:'ayu_tanaka'}]],'the long name is not resent');
 const g=fixture({initialName:long});g.open();g.typeHandle('ayu_tanaka');g.type('M'.repeat(55));
 assert.equal(submit(g).props.disabled,true,'an edited name over the limit still blocks');
});
test('the handle is sent trimmed, as compared',async()=>{
 const f=fixture();f.open();f.typeHandle('  ayu_tanaka ');f.submit();await settle();
 assert.deepEqual(JSON.parse(f.calls[0].init.body),{handle:'ayu_tanaka'});
});
