import 'server-only';
import {headers} from 'next/headers';
import {notFound} from 'next/navigation';
import {ADMIN_OPEN_HEADER,validAdminOpenNonce} from './page-audit';
/** Page-only: missing context must never become a late null-nonce audit. */
export async function requireAdminPageOpen():Promise<string>{
 const nonce=(await headers()).get(ADMIN_OPEN_HEADER);
 if(!validAdminOpenNonce(nonce))notFound();
 return nonce;
}
