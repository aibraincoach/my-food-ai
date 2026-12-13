import {APP_NAME} from '@/lib/brand';
import {AGENT_TOOLS} from './mcp-tools';
import {AGENT_HTTP} from './ops';
import {AGENT_LIMITS} from './contract';
type Schema={type?:string;properties?:Record<string,unknown>;required?:string[];additionalProperties?:boolean};
const errorDescriptions:Record<number,string>={400:'Invalid request.',401:'Missing, invalid or revoked token.',403:'Read-only key cannot write meals.',404:'Meal not found for this token owner.',413:'Request body exceeds '+AGENT_LIMITS.bodyBytes+' bytes.',429:'Token call limit reached ('+AGENT_LIMITS.callsPerMinute+' calls per minute).',500:'Unexpected server failure.',503:'Service unavailable.'};
const response=(description:string,schema:Record<string,unknown>)=>({description,content:{'application/json':{schema}}});
/** Public metadata only. It reads the same tool fields and HTTP operation contract as the handlers. */
export function agentOpenApi(origin:string){
 const url=new URL(origin);
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw new TypeError('A plain HTTP origin is required.');
 const paths:Record<string,Record<string,unknown>>={};
 for(const [name,contract] of Object.entries(AGENT_HTTP)){
  const tool=AGENT_TOOLS.find(tool=>tool.name===name);if(!tool)throw new Error('Agent operation has no tool definition.');
  const input=tool.inputSchema as Schema,properties=input.properties??{},pathId=contract.path.includes('{id}');
  const parameters:Record<string,unknown>[]=[];
  if(pathId)parameters.push({name:'id',in:'path',required:true,schema:properties.id});
  if(contract.method==='get')for(const [key,schema]of Object.entries(properties))if(key!=='id')parameters.push({name:key,in:'query',required:input.required?.includes(key)??false,schema});
  const bodyProperties=Object.fromEntries(Object.entries(properties).filter(([key])=>!pathId||key!=='id'));
  const body=pathId?{...input,properties:bodyProperties,required:input.required?.filter(key=>key!=='id')??[]}:input;
  const responses:Record<string,unknown>={
   [contract.status]:response(tool.description,{type:'object',additionalProperties:true}),
  };
  for(const status of contract.errors)responses[status]=response(errorDescriptions[status],{type:'object',properties:{error:{type:'string'}},required:['error'],additionalProperties:false});
  const operation={operationId:name,description:tool.description,...(parameters.length?{parameters}:{}),...(contract.method==='post'?{requestBody:{required:true,content:{'application/json':{schema:body}}}}:{}),responses};
  (paths[contract.path]??={})[contract.method]=operation;
 }
 return{openapi:'3.1.0',info:{title:APP_NAME+' agent API',version:'1.0.0'},servers:[{url:url.origin}],security:[{bearer:[]}],paths,components:{securitySchemes:{bearer:{type:'http',scheme:'bearer'}}}};
}
