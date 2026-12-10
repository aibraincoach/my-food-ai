import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFileSync} from 'node:fs';import {EventEmitter} from 'node:events';
import {deliveryAfterFailure} from '../src/lib/reports/contract.ts';
const source=ts.transpileModule(readFileSync(new URL('../src/lib/reports/smtp.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture({dataCode=250,closeAfterData=false,failBeforeData=false,secure=true,plaintextTail=false}={}){
 const writes=[];let sockets=[],tls=false,destroyed=0,handoffs=0;
 class FakeSocket extends EventEmitter{write(line){writes.push(line);queueMicrotask(()=>{
  if(failBeforeData&&line.startsWith('AUTH')){this.emit('error',Error('private synthetic failure'));return;}
  if(line.startsWith('AUTH'))assert.equal(tls,true,'no credentials before TLS');
  if(line.includes('\r\n.\r\n')){if(closeAfterData)this.emit('close');else this.emit('data',Buffer.from(`${dataCode} response\r\n`));}
  else this.emit('data',Buffer.from(line.startsWith('EHLO')?'250-server\r\n250 ok\r\n':line.startsWith('STARTTLS')?'220 ready\r\n'+(plaintextTail?'550 ':''):line.startsWith('AUTH')?'235 ok\r\n':line.startsWith('DATA')?'354 ready\r\n':'250 ok\r\n'));
 });return true;}destroy(){destroyed++;}}
 const connect=options=>{assert.equal(options.host,'smtp.invalid');const socket=new FakeSocket();sockets.push(socket);queueMicrotask(()=>socket.emit('data',Buffer.from('220 hello\r\n')));return socket;};
 const connectTls=options=>{assert.equal(options.rejectUnauthorized,true);tls=true;if(options.socket){const socket=new FakeSocket();sockets.push(socket);queueMicrotask(()=>socket.emit('secureConnect'));return socket;}return connect(options);};
 const exports={};vm.runInNewContext(source,{exports,Buffer,setTimeout,clearTimeout,Date,require(name){if(name==='node:net')return{connect};if(name==='node:tls')return{connect:connectTls};if(name==='./contract')return{deliveryAfterFailure};throw Error(name);}});
 return {writes,get destroyed(){return destroyed;},get handoffs(){return handoffs;},run:()=>exports.smtpTransport({host:'smtp.invalid',port:465,secure,user:'synthetic',password:'synthetic',from:'sender@example.invalid',to:'target@example.invalid'},{subject:'Meal report',messageId:'<stable@example.invalid>',text:'.dot\n食事 🍷'},()=>handoffs++)};
}
for(const secure of [true,false])test(`actual SMTP transport ${secure?'TLS':'STARTTLS'} accepts once, authenticates only over TLS and closes`,async()=>{
 const f=fixture({secure});assert.equal(await f.run(),'accepted');assert.equal(f.handoffs,1);assert.ok(f.destroyed);const data=f.writes.find(s=>s.includes('Content-Transfer-Encoding: base64'));assert.ok(data);assert.equal(Buffer.from(data.split('\r\n\r\n')[1].split('\r\n.\r\n')[0].replace(/\r\n/g,''),'base64').toString('utf8'),'.dot\n食事 🍷');assert.equal(f.writes.filter(s=>s.startsWith('MAIL FROM')).length,1);
});
test('explicit DATA rejection is definite nonacceptance; lost reply after DATA is unknown',async()=>{
 const rejected=fixture({dataCode:550});assert.equal(await rejected.run(),'definitely_not_accepted');assert.equal(rejected.handoffs,1);
 const lost=fixture({closeAfterData:true});assert.equal(await lost.run(),'delivery_unknown');assert.equal(lost.handoffs,1);assert.ok(lost.destroyed);
 const early=fixture({failBeforeData:true});assert.equal(await early.run(),'definitely_not_accepted');assert.equal(early.handoffs,0);
});

test('STARTTLS discards plaintext parser fragments before encrypted reply parsing',async()=>{const f=fixture({secure:false,plaintextTail:true});assert.equal(await f.run(),'accepted');assert.equal(f.handoffs,1);});
