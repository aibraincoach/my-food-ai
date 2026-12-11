import {requestAuthorLocale} from '@/lib/posts/author-locale';
import {createAdminClient} from '@/lib/supabase/admin';
import {AGENT_SUCCESS} from '@/lib/agents/contract';
import { readAgentText } from '@/lib/agents/request-body';
import { authenticateBearer, agentErrorResponse, requireAgentWrite } from '@/lib/agents/tokens';
import { listMeals, logMeal } from '@/lib/agents/ops';
import { kickoffAgentWork } from '@/lib/agents/kickoff';
export async function POST(request: Request) {
  try {
    const identity = await authenticateBearer(request);
    requireAgentWrite(identity);
    const result = await logMeal(identity, JSON.parse(await readAgentText(request)),createAdminClient(),await requestAuthorLocale(request));
    kickoffAgentWork(request);
    return Response.json(result, { status: AGENT_SUCCESS.log_meal, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return agentErrorResponse(error); }
}
export async function GET(request: Request) {
  try {
    const identity = await authenticateBearer(request);
    const search = new URL(request.url).searchParams;
    return Response.json(await listMeals(identity, { ...(search.has('from') ? { from: search.get('from') } : {}), ...(search.has('to') ? { to: search.get('to') } : {}), ...(search.has('limit') ? { limit: Number(search.get('limit')) } : {}) }), { status:AGENT_SUCCESS.list_meals, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return agentErrorResponse(error); }
}
