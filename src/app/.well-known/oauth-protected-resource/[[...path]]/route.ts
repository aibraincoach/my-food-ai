import {OAUTH_JSON_HEADERS,protectedResourceMetadata} from '@/lib/oauth/metadata';
// RFC 9728: served at the root and at the path-inserted form for /mcp.
type Context={params:Promise<{path?:string[]}>};
export async function GET(_request:Request,context:Context){
  const path=(await context.params).path;
  if(path&&(path.length!==1||path[0]!=='mcp'))return new Response(null,{status:404,headers:OAUTH_JSON_HEADERS});
  return Response.json(protectedResourceMetadata(),{headers:{...OAUTH_JSON_HEADERS,'Access-Control-Allow-Origin':'*'}});
}
