import {AGENT_LIMITS} from './contract';
import {abortSignals} from '@/lib/cancellation';
export type ReadCall='tools/list'|'list_meals'|'get_meal';
export function readCallTemplate(call:ReadCall){return JSON.stringify(call==='tools/list'?{jsonrpc:'2.0',id:1,method:'tools/list'}:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:call,arguments:call==='list_meals'?{limit:1}:{id:'<meal-id>'}}},null,2);}
export function parseReadCall(source:string){
 if(new TextEncoder().encode(source).length>AGENT_LIMITS.bodyBytes)throw Error('Request too large');
 const value=JSON.parse(source);if(!value||Array.isArray(value)||value.jsonrpc!=='2.0'||value.id!==1||Object.keys(value).some(key=>!['jsonrpc','id','method','params'].includes(key)))throw Error('Choose a read call');
 if(value.method==='tools/list'&&value.params===undefined)return value;
 if(value.method!=='tools/call'||!value.params||Array.isArray(value.params)||Object.keys(value.params).some(key=>!['name','arguments'].includes(key))||!['list_meals','get_meal'].includes(value.params.name))throw Error('Choose a read call');
 const args=value.params.arguments;if(!args||typeof args!=='object'||Array.isArray(args))throw Error('Invalid read arguments');
 if(value.params.name==='get_meal'){if(Object.keys(args).length!==1||typeof args.id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(args.id))throw Error('Enter a meal id');}
 else{if(Object.keys(args).some(key=>!['limit','from','to'].includes(key))||args.limit!==undefined&&(!Number.isInteger(args.limit)||args.limit<1||args.limit>50)||['from','to'].some(key=>args[key]!==undefined&&(typeof args[key]!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(args[key])||!Number.isFinite(Date.parse(args[key])))))throw Error('Invalid read arguments');}
 return value;
}
export async function runReferenceCall(token:string,source:string,signal:AbortSignal,fetcher:typeof fetch=fetch){
 if(!/^mfa_(?:live|read)_[A-Za-z0-9]{32}$/.test(token))throw Error('Token required');
 const body=JSON.stringify(parseReadCall(source)),scope=abortSignals.scope([signal],10000);
 try{scope.signal.throwIfAborted();const response=await fetcher('/mcp',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body,signal:scope.signal,credentials:'omit',cache:'no-store',redirect:'error',mode:'same-origin'});
  let answer='',bytes=0;const decoder=new TextDecoder();const reader=response.body?.getReader();if(reader)try{for(;;){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>65536){void reader.cancel().catch(()=>{});throw Error('Answer too large');}answer+=decoder.decode(part.value,{stream:true});}}finally{reader.releaseLock();}
  answer+=decoder.decode();scope.signal.throwIfAborted();return{status:response.status,answer:answer.replaceAll(token,'[redacted]').replace(/mfa_(?:live|read)_[A-Za-z0-9]{32}/g,'[redacted]').replace(/\/mcp\/k\/[^\s"'<>]+/g,'/mcp/k/[redacted]')};
 }finally{scope.dispose();}
}
