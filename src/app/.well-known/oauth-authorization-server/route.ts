import {OAUTH_JSON_HEADERS,authorizationServerMetadata} from '@/lib/oauth/metadata';
// RFC 8414 authorization server metadata.
export function GET(){return Response.json(authorizationServerMetadata(),{headers:{...OAUTH_JSON_HEADERS,'Access-Control-Allow-Origin':'*'}});}
