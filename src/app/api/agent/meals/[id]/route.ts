import {AGENT_SUCCESS} from '@/lib/agents/contract';
import { readAgentText } from '@/lib/agents/request-body';
import { authenticateBearer, agentErrorResponse, requireAgentWrite } from '@/lib/agents/tokens';
import { correctMeal, getMeal } from '@/lib/agents/ops';
import { kickoffAgentWork } from '@/lib/agents/kickoff';
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, { params }: Context) {
  try { return Response.json(await getMeal(await authenticateBearer(request), (await params).id), { status:AGENT_SUCCESS.get_meal, headers: { 'Cache-Control': 'no-store' } }); }
  catch (error) { return agentErrorResponse(error); }
}
export async function POST(request: Request, { params }: Context) {
  try {
    const identity = await authenticateBearer(request);
    requireAgentWrite(identity);
    const body = JSON.parse(await readAgentText(request));
    const result = await correctMeal(identity, (await params).id, body?.text);
    kickoffAgentWork(request);
    return Response.json(result, { status: AGENT_SUCCESS.correct_meal, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return agentErrorResponse(error); }
}
