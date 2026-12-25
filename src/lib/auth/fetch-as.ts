import {storedSessionOwner} from './stored-session-owner';

/** Names the person a request is from. The sign-in cookie joins a request only on its way out, so someone who signs in
 * at that instant could otherwise send another person's photo or words as their own. The server treats a request whose
 * cookie belongs to anyone else as signed out (createClient in lib/supabase/server.ts). A request without this header, as
 * from a page opened before this rule, is served as before. */
export const PERSON_HEADER='x-signed-in-as';

export async function fetchAs(owner:string|null|undefined,input:RequestInfo|URL,init:RequestInit={},request:typeof fetch=fetch):Promise<Response>{
 // Signed upload addresses belong to another site, which refuses unknown headers. They carry their owner's folder already.
 if(!owner||typeof input!=='string'||!input.startsWith('/'))return request(input,init);
 const headers=new Headers(init.headers);headers.set(PERSON_HEADER,owner);
 const response=await request(input,{...init,headers});
 if(response.status!==401)return response;
 const now=storedSessionOwner();
 return now&&now!==owner?Response.json({message_code:'route_0b8ac49fa994'},{status:403}):response;
}
