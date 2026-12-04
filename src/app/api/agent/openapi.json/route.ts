import {agentOpenApi} from '@/lib/agents/openapi';
export function GET(request:Request){
 return Response.json(agentOpenApi(new URL(request.url).origin),{headers:{'Cache-Control':'public, max-age=300'}});
}
