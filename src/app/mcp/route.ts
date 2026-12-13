import {browserMcpResponse} from '@/lib/agents/reference-browser';
import {mcpPost} from '@/lib/agents/mcp';
import {authenticateMcpBearer,agentErrorResponse,AGENT_RESPONSE_HEADERS} from '@/lib/agents/tokens';
import {mcpChallenge,mcpScopeChallenge} from '@/lib/oauth/metadata';
// A 401 on /mcp names the protected-resource metadata, so ChatGPT can start OAuth.
const challenged=(request:Request,response:Response)=>{
  if(response.status===401)response.headers.set('WWW-Authenticate',mcpChallenge(request.headers.has('authorization')));
  if(response.status===403)response.headers.set('WWW-Authenticate',mcpScopeChallenge());
  return response;
};
export async function POST(request:Request){return challenged(request,await mcpPost(request));}
export function GET(request?:Request) { return browserMcpResponse(request)??new Response(null, { status: 405, headers: { ...AGENT_RESPONSE_HEADERS,Allow: 'POST, DELETE',Vary:'Accept' } }); }
export function HEAD(){return new Response(null,{status:405,headers:{...AGENT_RESPONSE_HEADERS,Allow:'POST, DELETE',Vary:'Accept'}});}
export async function DELETE(request: Request) {
  try { await authenticateMcpBearer(request); return new Response(null, { status: 204,headers:AGENT_RESPONSE_HEADERS }); }
  catch (error) { return challenged(request,agentErrorResponse(error)); }
}
