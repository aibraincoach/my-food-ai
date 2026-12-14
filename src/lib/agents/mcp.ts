import {requestAuthorLocale} from '@/lib/posts/author-locale';
import {machineMessage} from '@/i18n/machine-messages';
import { readAgentText } from '@/lib/agents/request-body';
import { authenticateMcpBearer, agentErrorResponse, AgentError, type AgentIdentity, AGENT_RESPONSE_HEADERS,redactAgentSecrets } from '@/lib/agents/tokens';
import { AGENT_TOOLS } from '@/lib/agents/mcp-tools';
import { callTool, type AgentArgs } from '@/lib/agents/ops';
import { kickoffAgentWork } from '@/lib/agents/kickoff';
/** Which tools a key or connection may see and call. */
export function toolAllowed(identity:AgentIdentity,name:string):boolean{
  if(name==='list_meals'||name==='get_meal')return true;
  if(name==='log_meal')return identity.mode==='read_write'||identity.mode==='read_add';
  return identity.mode==='read_write';
}
const insufficientScope=()=>new AgentError('agentReadOnly',403);
const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
export async function mcpPost(request: Request,authenticate:(request:Request,calls?:number)=>Promise<AgentIdentity>=authenticateMcpBearer) {
  try {
    const raw = await readAgentText(request);
    let body: unknown;
    try { body = JSON.parse(raw); } catch {
      await authenticate(request);
      return Response.json(rpcError(null, -32700, machineMessage("route_65837ce7a4be")),{headers:AGENT_RESPONSE_HEADERS});
    }
    const batch = Array.isArray(body);
    const requests: unknown[] = Array.isArray(body) ? body : [body];
    const identity = await authenticate(request, requests.length);
    // Refuse a read-only batch containing writes before any entry can run.
    // An OAuth connection (meals:read_add) may log but never correct.
    if(identity.mode!=='read_write')for(const entry of requests){
      if(!entry||typeof entry!=='object'||Array.isArray(entry))continue;
      const rpc=entry as {method?:unknown;params?:{name?:unknown}};
      if(rpc.method==='tools/call'&&((identity.mode==='read_only'&&rpc.params?.name==='log_meal')||rpc.params?.name==='correct_meal'))throw insufficientScope();
    }
    if (!requests.length) return Response.json(rpcError(null, -32600, machineMessage("route_97b1d0e9352f")),{headers:AGENT_RESPONSE_HEADERS});
    let work = false;
    const responses = [];
    for (const entry of requests) {
      const rpc = entry as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown } | null;
      if (!rpc || typeof rpc !== 'object' || rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string' ||
        (rpc.id !== undefined && rpc.id !== null && typeof rpc.id !== 'number' && typeof rpc.id !== 'string')) {
        responses.push(rpcError(null, -32600, machineMessage("route_97b1d0e9352f"))); continue;
      }
      const notification = !Object.hasOwn(rpc, 'id');
      const params = rpc.params;
      let result: unknown;
      let error: { code: number; message: string } | undefined;
      switch (rpc.method) {
        case 'initialize': result = { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'my-food-ai', version: '1.0.0' } }; break;
        case 'notifications/initialized': break;
        case 'ping': result = {}; break;
        case 'tools/list': result = { tools: AGENT_TOOLS.filter(tool=>toolAllowed(identity,tool.name)) }; break;
        case 'tools/call': {
          if (!params || typeof params !== 'object' || Array.isArray(params)) { error = { code: -32602, message: machineMessage("route_7a57cdae960d") }; break; }
          const { name, arguments: args = {} } = params as { name?: unknown; arguments?: unknown };
          if (!args || typeof args !== 'object' || Array.isArray(args)) { error = { code: -32602, message: machineMessage("route_7a57cdae960d") }; break; }
          try {
            const data = await callTool(identity, name, args as AgentArgs,await requestAuthorLocale(request));
            work ||= name === 'log_meal' || name === 'correct_meal';
            result = { content: [{ type: 'text', text: JSON.stringify(data) }] };
          } catch (failure) {
            result = { content: [{ type: 'text', text: failure instanceof AgentError ? redactAgentSecrets(failure.message) : machineMessage("route_91d213c5adb6") }], isError: true };
          }
          break;
        }
        default: error = { code: -32601, message: machineMessage("route_a362d1ab7712") };
      }
      if (!notification) responses.push(error ? rpcError(rpc.id, error.code, error.message) : { jsonrpc: '2.0', id: rpc.id, result: result ?? {} });
    }
    if (work) kickoffAgentWork(request);
    if (!responses.length) return new Response(null, { status: 202,headers:AGENT_RESPONSE_HEADERS });
    return Response.json(batch ? responses : responses[0], { headers: AGENT_RESPONSE_HEADERS });
  } catch (error) { return agentErrorResponse(error); }
}
