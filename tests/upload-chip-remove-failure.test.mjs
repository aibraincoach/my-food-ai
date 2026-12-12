import {acknowledgedAudienceNotice} from './fixtures/acknowledged-audience-notice.mjs';
import * as cancellationModule from '../src/lib/cancellation.ts';
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import fs from 'node:fs';import ts from 'typescript';import {createTranslator} from 'next-intl';
import {UploadManager} from '../src/lib/posts/upload-manager.ts';import * as captureFailure from '../src/lib/posts/capture-failure.ts';import {renderFailureMessage} from '../src/i18n/failure-code.ts';
const jsx=(type,props)=>({type,props:props??{}}),flush=()=>new Promise(resolve=>setImmediate(resolve));
function nodes(node){if(!node||typeof node!=='object')return[];if(Array.isArray(node))return node.flatMap(nodes);return[node,...nodes(node.props?.children)];}
function text(node){if(node===null||node===undefined||typeof node==='boolean')return'';if(typeof node==='string'||typeof node==='number')return String(node);if(Array.isArray(node))return node.map(text).join('');return text(node.props?.children);}
for(const locale of ['en','ja'])for(const lost of [false,true])for(const action of lost?['remove','retake-fails','retake-succeeds']:['remove'])test(`${locale} ${lost?'lost':'kept'} attachment ${action}: camera and durable removal outcomes remain visible`,async()=>{
 const row={operationId:'attachment',ownerId:'owner',createdAt:1,reservedAt:1,caption:'Leftovers',eatenAt:null,location:null,options:{},files:lost?[]:[new File(['photo'],'photo.jpg',{type:'image/jpeg'})],snapshot:null,posted:true,attachment:{postId:'meal',notEaten:true},state:'failed',failure:{code:'serverFailed'},photoLost:lost,sent:0,total:0};
 const rows=new Map([[row.operationId,row]]),order=[];let removes=0,network=0,removeFails=action!=='retake-succeeds';
 const store={all:async()=>[...rows.values()],allIntents:async()=>[],putIntent:async()=>{},put:async data=>rows.set(data.operationId,data),remove:async id=>{order.push('remove');removes++;if(removeFails)throw Error('IndexedDB removal failed');rows.delete(id);},clear:async()=>rows.clear()};
 const draft={setProgress(){},setSnapshotListener(){},restore(){}};
 const manager=new UploadManager(store,()=>draft,async()=>{},async()=>{network++;throw Error('No network');},async()=>'owner',undefined,undefined,acknowledgedAudienceNotice);await manager.initialize('owner');
 const messages=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8')),translate=namespace=>createTranslator({locale,messages,namespace,onError(error){throw error;}}),failure=(code,values)=>renderFailureMessage(code,values,{api:translate('api'),capture:translate('capture')});
 let cursor=0;const state=[];const deps={
  '@/i18n/failure-messages':{useFailureMessages:()=>failure},'next-intl':{useTranslations:translate},'@/lib/posts/capture-failure':captureFailure,
  react:{useEffect(){},useState:initial=>{const index=cursor++;if(!(index in state))state[index]=initial;return[state[index],value=>state[index]=typeof value==='function'?value(state[index]):value];}},
  'react/jsx-runtime':{jsx,jsxs:jsx},'react-dom':{createPortal:x=>x},'next/navigation':{usePathname:()=>'/posts/meal',useRouter:()=>({push(){}})},
  '@/lib/supabase/client':{createClient:()=>{throw Error('Effects are not exercised in this unit');}},'@/lib/posts/upload-manager':{uploadManager:manager},'@/lib/posts/upload-target':{uploadTargetsPost:()=>true},'./useUploads':{useUploads:()=>manager.list()},'./UploadBar':{default:()=>null},
 };
 const code=ts.transpileModule(fs.readFileSync(new URL('../src/components/UploadChip.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,exports={};vm.runInNewContext(code,{exports,require:name=>{if(name==='@/lib/cancellation')return cancellationModule;assert.ok(name in deps,name);return deps[name];},setTimeout,console,CustomEvent,window:{dispatchEvent(event){assert.equal(event.type,'open-entry');assert.equal(event.detail.entry,'camera');assert.equal(event.detail.forPost,'meal');assert.equal(event.detail.notEaten,true);order.push('camera');}}});
 const render=()=>{cursor=0;return exports.default({});};
 try{
  const button=nodes(render()).find(n=>n.type==='button'&&(action==='remove'?text(n)===messages.capture.remove:text(n)===captureFailure.captureFailureText(row.failure,failure)));assert.ok(button);button.props.onClick();await flush();await flush();const tree=render();
  if(action!=='remove')assert.deepEqual(order,['camera','remove'],'camera opens before durable retirement');
  if(action==='retake-succeeds'){assert.equal(manager.list().length,0);assert.equal(rows.size,0);assert.equal(removes,1);assert.equal(network,0);assert.ok(!nodes(tree).some(n=>n.props?.role==='alert'));return;}

  assert.equal(manager.list().length,1);assert.equal(rows.has('attachment'),true);assert.equal(removes,1);assert.equal(network,0);
  assert.ok(nodes(tree).some(n=>n.props?.role==='alert'&&text(n)===messages.post.removePhotoFailedRetry),'existing PM-adopted removal failure is visible');
  assert.ok(nodes(tree).some(n=>n.type==='button'&&text(n)===messages.capture.remove),'Remove stays available');await flush();assert.equal(removes,1,'no quiet second remove');
  if(action==='retake-fails'){removeFails=false;const retryRemove=nodes(tree).find(n=>n.type==='button'&&text(n)===messages.capture.remove);retryRemove.props.onClick();await flush();await flush();assert.equal(manager.list().length,0);assert.equal(rows.size,0);assert.equal(removes,2);assert.ok(!nodes(render()).some(n=>n.props?.role==='alert'));}
  if(!lost){let retries=0;manager.retry=id=>{assert.equal(id,'attachment');retries++;};const retry=nodes(tree).find(n=>n.type==='button'&&text(n)===messages.capture.not_saved_try_again);assert.ok(retry);retry.props.onClick();assert.equal(retries,1);assert.ok(!nodes(render()).some(n=>n.props?.role==='alert'&&text(n)===messages.post.removePhotoFailedRetry),'retry clears stale removal failure');}
 }finally{await manager.clear();}
});
