import {INVALID_REQUEST,exchangeToken} from '@/lib/oauth/service';
import {OAUTH_JSON_HEADERS} from '@/lib/oauth/metadata';
export async function POST(request:Request){
  if(!(request.headers.get('content-type')??'').startsWith('application/x-www-form-urlencoded'))return Response.json(INVALID_REQUEST.body,{status:INVALID_REQUEST.status,headers:OAUTH_JSON_HEADERS});
  const text=await request.text();
  if(text.length>8192)return Response.json(INVALID_REQUEST.body,{status:INVALID_REQUEST.status,headers:OAUTH_JSON_HEADERS});
  const result=await exchangeToken(new URLSearchParams(text));
  return Response.json(result.body,{status:result.status,headers:{...OAUTH_JSON_HEADERS,Pragma:'no-cache'}});
}
