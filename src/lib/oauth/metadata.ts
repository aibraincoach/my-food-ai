import {SITE_URL} from '@/lib/brand';
/** Round 51 (#1450): one scope, the PM's smallest set: read and add your own meals. */
export const OAUTH_SCOPE='meals:read_add';
export const OAUTH_ISSUER=SITE_URL;
/** The protected resource is /mcp; tokens are bound to it (RFC 8707). */
export const MCP_RESOURCE=`${SITE_URL}/mcp`;
export const PROTECTED_RESOURCE_METADATA_URL=`${SITE_URL}/.well-known/oauth-protected-resource`;
export const mcpChallenge=()=>`Bearer resource_metadata="${PROTECTED_RESOURCE_METADATA_URL}", scope="${OAUTH_SCOPE}"`;
/** RFC 9728. */
export function protectedResourceMetadata(){
  return {resource:MCP_RESOURCE,authorization_servers:[OAUTH_ISSUER],scopes_supported:[OAUTH_SCOPE],bearer_methods_supported:['header']};
}
/** RFC 8414, with RFC 9207 iss on every authorization response and CIMD clients. */
export function authorizationServerMetadata(){
  return {
    issuer:OAUTH_ISSUER,
    authorization_endpoint:`${SITE_URL}/oauth/authorize`,
    token_endpoint:`${SITE_URL}/oauth/token`,
    revocation_endpoint:`${SITE_URL}/oauth/revoke`,
    response_types_supported:['code'],
    grant_types_supported:['authorization_code','refresh_token'],
    code_challenge_methods_supported:['S256'],
    token_endpoint_auth_methods_supported:['none'],
    revocation_endpoint_auth_methods_supported:['none'],
    scopes_supported:[OAUTH_SCOPE],
    authorization_response_iss_parameter_supported:true,
    client_id_metadata_document_supported:true,
  };
}
export const OAUTH_JSON_HEADERS={'Cache-Control':'no-store','Content-Type':'application/json'} as const;
