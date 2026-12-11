import 'server-only';
import {requireAdminPageOpen} from './page-open';
import {readAdminContent} from './content';
/** APIs call readAdminContent directly and never acquire forwarded page headers. */
export async function readAdminPageContent(surface:'person'|'feed',target:string,before:string|null,signal:AbortSignal){
 const nonce=await requireAdminPageOpen();
 signal.throwIfAborted();
 return readAdminContent(surface,target,before,signal,nonce);
}
