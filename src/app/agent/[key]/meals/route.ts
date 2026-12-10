import {agentErrorResponse}from '@/lib/agents/tokens';
import {readAgentAddress,refuseAgentAddressWrite} from '@/lib/agents/address';
type Context={params:Promise<{key:string}>};
export async function GET(request:Request,{params}:Context){try{return await readAgentAddress(request,(await params).key);}catch(error){return agentErrorResponse(error);}}
export async function POST(_request:Request,{params}:Context){try{return await refuseAgentAddressWrite((await params).key);}catch(error){return agentErrorResponse(error);}}
export const PUT=POST;
export const PATCH=POST;
export const DELETE=POST;
export const HEAD=POST;
