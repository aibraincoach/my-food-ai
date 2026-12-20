import {machineMessage} from '@/i18n/machine-messages';
import {readAgentText} from '@/lib/agents/request-body';
import {authenticateOwnerBearer,agentErrorResponse,type AgentIdentity,AGENT_RESPONSE_HEADERS,redactAgentSecrets} from '@/lib/agents/tokens';
import {OWNER_TOOLS} from '@/lib/agents/owner-tools';
import {callOwnerTool,type OwnerArgs} from '@/lib/agents/owner-ops';
const rpcError=(id:unknown,code:number,message:string)=>({jsonrpc:'2.0',id:id??null,error:{code,message}});
/** #1807 owner-only MCP: JSON-RPC 2.0 over POST, read-only tools only. */
export async function ownerMcpPost(request:Request,authenticate:(request:Request,calls?:number)=>Promise<AgentIdentity>=authenticateOwnerBearer){
 try{
  const raw=await readAgentText(request);
  let body:unknown;
  try{body=JSON.parse(raw);}catch{
   await authenticate(request);
   return Response.json(rpcError(null,-32700,machineMessage('route_65837ce7a4be')),{headers:AGENT_RESPONSE_HEADERS});
  }
  const batch=Array.isArray(body);
  const requests:unknown[]=Array.isArray(body)?body:[body];
  const identity=await authenticate(request,requests.length);
  if(!requests.length)return Response.json(rpcError(null,-32600,machineMessage('route_97b1d0e9352f')),{headers:AGENT_RESPONSE_HEADERS});
  const responses=[];
  for(const entry of requests){
   const rpc=entry as {jsonrpc?:unknown;id?:unknown;method?:unknown;params?:unknown}|null;
   if(!rpc||typeof rpc!=='object'||rpc.jsonrpc!=='2.0'||typeof rpc.method!=='string'||
    (rpc.id!==undefined&&rpc.id!==null&&typeof rpc.id!=='number'&&typeof rpc.id!=='string')){
    responses.push(rpcError(null,-32600,machineMessage('route_97b1d0e9352f')));continue;
   }
   const notification=!Object.hasOwn(rpc,'id');
   const params=rpc.params;
   let result:unknown;
   let error:{code:number;message:string}|undefined;
   switch(rpc.method){
    case 'initialize':result={protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'my-food-ai-owner',version:'1.0.0'}};break;
    case 'notifications/initialized':break;
    case 'ping':result={};break;
    case 'tools/list':result={tools:OWNER_TOOLS};break;
    case 'tools/call':{
     if(!params||typeof params!=='object'||Array.isArray(params)){error={code:-32602,message:machineMessage('route_7a57cdae960d')};break;}
     const {name,arguments:args={}}=params as {name?:unknown;arguments?:unknown};
     if(!args||typeof args!=='object'||Array.isArray(args)){error={code:-32602,message:machineMessage('route_7a57cdae960d')};break;}
     const outcome=await callOwnerTool(identity,name,args as OwnerArgs);
     if(outcome.ok)result=outcome.kind==='photo'
      ?{content:[{type:'image',data:Buffer.from(outcome.bytes).toString('base64'),mimeType:outcome.type}]}
      :{content:[{type:'text',text:JSON.stringify(outcome.value)}]};
     else result={content:[{type:'text',text:redactAgentSecrets(machineMessage(outcome.code))}],isError:true};
     break;
    }
    default:error={code:-32601,message:machineMessage('route_a362d1ab7712')};
   }
   if(!notification)responses.push(error?rpcError(rpc.id,error.code,error.message):{jsonrpc:'2.0',id:rpc.id,result:result??{}});
  }
  if(!responses.length)return new Response(null,{status:202,headers:AGENT_RESPONSE_HEADERS});
  return Response.json(batch?responses:responses[0],{headers:AGENT_RESPONSE_HEADERS});
 }catch(error){return agentErrorResponse(error);}
}
