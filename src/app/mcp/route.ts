import {mcpPost} from '@/lib/agents/mcp';
import {authenticateBearer,agentErrorResponse,AGENT_RESPONSE_HEADERS} from '@/lib/agents/tokens';
export async function POST(request:Request){return mcpPost(request);}
export function GET() { return new Response(null, { status: 405, headers: { ...AGENT_RESPONSE_HEADERS,Allow: 'POST, DELETE' } }); }
export async function DELETE(request: Request) {
  try { await authenticateBearer(request); return new Response(null, { status: 204,headers:AGENT_RESPONSE_HEADERS }); }
  catch (error) { return agentErrorResponse(error); }
}
