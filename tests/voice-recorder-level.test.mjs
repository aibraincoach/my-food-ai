import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createTranslator} from 'next-intl';
import * as levels from '../src/lib/audio/level.ts';
import {encodeWav} from '../src/lib/audio/wav-encoder.ts';
import {DisplayError} from '../src/i18n/display-error.ts';
import * as failures from '../src/lib/posts/capture-failure.ts';

function harness(locale='en',props={}){
 const messages=JSON.parse(fs.readFileSync('messages/'+locale+'.json','utf8'));
 const t=createTranslator({locale,messages,namespace:'capture',onError:e=>{throw e;}});
 const slots=[],effects=[],frames=new Map(),requests=[],nodes=[];
 let index=0,nextFrame=0,stopped=0,disconnected=0,closed=0,amplitude=0,transcript='',active=false;
 const hooks={useState(value){const i=index++;if(!(i in slots))slots[i]=value;return[slots[i],value=>{slots[i]=value;}];},useRef(value){const i=index++;return slots[i]??={current:value};},useEffect(fn,deps){const i=index++;if(!slots[i]){slots[i]=true;effects.push(fn());}else if(deps?.length)fn();}};
 const jsx=(type,props)=>({type,props});
 const analyser={fftSize:512,getFloatTimeDomainData(array){array.fill(amplitude);},disconnect(){disconnected++;}};
 const source={connect(){},disconnect(){disconnected++;}};
 class Context{sampleRate=16000;destination={};audioWorklet={addModule:async()=>{}};createAnalyser(){return analyser;}createMediaStreamSource(){return source;}async resume(){}async close(){closed++;}}
 class Worklet{port={onmessage:null,postMessage(){}};constructor(){nodes.push(this);}connect(){}disconnect(){disconnected++;}}
 const imports={'react':hooks,'react/jsx-runtime':{jsx,jsxs:jsx},'next-intl':{useTranslations:()=>t},'@/i18n/display-error':{DisplayError},'@/i18n/failure-messages':{useFailureMessages:()=>()=> 'Transcription failed'},'@/lib/posts/capture-failure':failures,'@/components/ui/Icon':{Icon:'icon'},'@/lib/audio/wav-encoder':{encodeWav},'@/lib/audio/limits':{MAX_RECORDING_SECONDS:120},'@/lib/audio/level':levels};
 imports['@/lib/auth/stored-session-owner']={storedSessionOwner:()=>'a'};imports['@/lib/auth/fetch-as']={fetchAs:async(person,url,init)=>{requests.push({person,url,init});return Response.json({transcript:'spoken words'});}};
 const exports={};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/components/VoiceRecorder.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:id=>{assert.ok(imports[id],id);return imports[id];},Float32Array,Math,Blob,FormData,AbortController,crypto,navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop(){stopped++;}}]})}},window:{AudioContext:Context},AudioContext:Context,AudioWorkletNode:Worklet,requestAnimationFrame:fn=>{const id=++nextFrame;frames.set(id,fn);return id;},cancelAnimationFrame:id=>frames.delete(id),setTimeout:()=>1,clearTimeout(){},Response});
 const render=()=>{index=0;return exports.default({...props,disabled:false,onTranscript:text=>{transcript=text;},onActiveChange:value=>{active=value;}});};
 function all(node){return Array.isArray(node)?node.flatMap(all):node&&typeof node==='object'?[node,...all(node.props?.children)]:[];}
 return {render,all,requests,nodes,button:tree=>all(tree).find(n=>n.type==='button'),meter:tree=>all(tree).find(n=>n.props?.role==='meter'),text:tree=>JSON.stringify(tree),tick(value){amplitude=value;const pending=[...frames.values()];frames.clear();pending.forEach(fn=>fn());},stats:()=>({frames:frames.size,stopped,disconnected,closed,transcript,active}),unmount:()=>effects.forEach(fn=>fn?.()),settle:()=>new Promise(resolve=>setImmediate(resolve))};
}
for(const locale of ['en','ja'])test(locale+': starting, real signal, rest, sending, cleanup and transcript',async()=>{
 const h=harness(locale);const start=h.button(h.render()).props.onClick();const starting=h.render();assert.match(h.text(starting),locale==='en'?/Starting the microphone/:/マイクを起動しています/);
 await start;await h.settle();h.tick(.1);let tree=h.render();assert.ok(h.meter(tree).props['aria-valuenow']>0);assert.equal(h.meter(tree).props['aria-label'],locale==='en'?'Microphone level':'マイクの音量');
 h.tick(0);tree=h.render();assert.equal(h.meter(tree).props['aria-valuenow'],0);
 h.button(tree).props.onClick();assert.equal(h.stats().frames,0,'stop cancels meter before worklet ack');assert.match(h.text(h.render()),locale==='en'?/Transcribing/:/文字/);
 await h.nodes[0].port.onmessage({data:{samples:new Float32Array(1024).fill(.1),stopped:true}});
 assert.equal(h.requests.length,1);assert.equal(h.stats().transcript,'spoken words');assert.equal(h.stats().active,false);assert.equal(h.stats().closed,1);assert.ok(h.stats().stopped>0);assert.ok(h.stats().disconnected>=3);h.tick(.1);assert.equal(h.stats().frames,0);
});
test('silent captured PCM never uploads even if visual analyser had a signal',async()=>{
 const h=harness();h.button(h.render()).props.onClick();await h.settle();h.tick(.1);h.button(h.render()).props.onClick();await h.nodes[0].port.onmessage({data:{samples:new Float32Array(4096),stopped:true}});
 assert.equal(h.requests.length,0);assert.match(h.text(h.render()),/No audio was recorded/);assert.equal(h.stats().active,false);assert.equal(h.stats().frames,0);
});
test('unmount stops owned tracks, analyser and animation loop',async()=>{
 const h=harness();h.button(h.render()).props.onClick();await h.settle();assert.equal(h.stats().frames,1);h.unmount();assert.equal(h.stats().frames,0);assert.ok(h.stats().stopped>0);assert.ok(h.stats().disconnected>=3);assert.equal(h.stats().closed,1);
});

test('spoken words go out as the person who opened the sheet, whoever is signed in when recording starts',async()=>{
 for(const [props,who] of [[{person:'opener'},'opener'],[{},'a']]){
  const h=harness('en',props);h.button(h.render()).props.onClick();await h.settle();h.button(h.render()).props.onClick();
  await h.nodes[0].port.onmessage({data:{samples:new Float32Array(1024).fill(.1),stopped:true}});assert.equal(h.requests[0].person,who);
 }
});
