import {browserMcpResponse} from '@/lib/agents/reference-browser';
import {mcpPost} from '@/lib/agents/mcp';
import {authenticateMcpBearer,agentErrorResponse,AGENT_RESPONSE_HEADERS} from '@/lib/agents/tokens';
import {withMcpChallenge} from '@/lib/oauth/metadata';
export async function POST(request:Request){return withMcpChallenge(request,await mcpPost(request));}
export function GET(request?:Request) { return browserMcpResponse(request)??new Response(null, { status: 405, headers: { ...AGENT_RESPONSE_HEADERS,Allow: 'POST, DELETE',Vary:'Accept' } }); }
export function HEAD(){return new Response(null,{status:405,headers:{...AGENT_RESPONSE_HEADERS,Allow:'POST, DELETE',Vary:'Accept'}});}
export async function DELETE(request: Request) {
  try { await authenticateMcpBearer(request); return new Response(null, { status: 204,headers:AGENT_RESPONSE_HEADERS }); }
  catch (error) { return withMcpChallenge(request,agentErrorResponse(error)); }
}
