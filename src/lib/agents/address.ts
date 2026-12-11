import {authenticateAddressKey,agentErrorResponse,requireAgentWrite,AGENT_RESPONSE_HEADERS} from './tokens';
import {listMeals,getMeal} from './ops';
/** Address credentials never enter an activity row, error detail or log. Only
 * the hash is sent to authentication; operations reuse the bearer data readers. */
export async function readAgentAddress(request:Request,key:unknown,id?:unknown):Promise<Response>{
 try{
  const identity=await authenticateAddressKey(key);
  const search=new URL(request.url).searchParams;
  const result=id===undefined?await listMeals(identity,{...(search.has('from')?{from:search.get('from')}:{}),...(search.has('to')?{to:search.get('to')}:{}),...(search.has('limit')?{limit:Number(search.get('limit'))}:{})}):await getMeal(identity,id);
  return Response.json(result,{headers:AGENT_RESPONSE_HEADERS});
 }catch(error){return agentErrorResponse(error);}
}
export async function refuseAgentAddressWrite(key:unknown):Promise<Response>{
 try{requireAgentWrite(await authenticateAddressKey(key));throw Error('Address write must never be authorized');}
 catch(error){return agentErrorResponse(error);}
}
