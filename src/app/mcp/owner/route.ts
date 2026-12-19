import {ownerMcpPost} from '@/lib/agents/owner-mcp';
import {authenticateOwnerBearer,agentErrorResponse,AGENT_RESPONSE_HEADERS} from '@/lib/agents/tokens';
export async function POST(request:Request){return ownerMcpPost(request);}
export function GET(){return new Response(null,{status:405,headers:{...AGENT_RESPONSE_HEADERS,Allow:'POST, DELETE'}});}
export const HEAD=GET;
export async function DELETE(request:Request){
 try{await authenticateOwnerBearer(request);return new Response(null,{status:204,headers:AGENT_RESPONSE_HEADERS});}
 catch(error){return agentErrorResponse(error);}
}
