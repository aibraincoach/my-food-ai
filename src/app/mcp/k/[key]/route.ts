import {mcpPost} from '@/lib/agents/mcp';
import {authenticateLinkKey,agentErrorResponse,AGENT_RESPONSE_HEADERS} from '@/lib/agents/tokens';
type Context={params:Promise<{key:string}>};
export async function POST(request:Request,context:Context){
 try{const {key}=await context.params;return await mcpPost(request,(_request,calls)=>authenticateLinkKey(key,calls));}
 catch(error){return agentErrorResponse(error);}
}
export async function DELETE(_request:Request,context:Context){
 try{await authenticateLinkKey((await context.params).key);return new Response(null,{status:204,headers:AGENT_RESPONSE_HEADERS});}
 catch(error){return agentErrorResponse(error);}
}
export async function GET(_request:Request,context:Context){
 try{await authenticateLinkKey((await context.params).key);return new Response(null,{status:405,headers:{...AGENT_RESPONSE_HEADERS,Allow:'POST, DELETE'}});}
 catch(error){return agentErrorResponse(error);}
}
export const HEAD=GET;
