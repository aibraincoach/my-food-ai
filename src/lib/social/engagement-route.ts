import {belongsToAnother} from '@/lib/auth/claimed-owner';
import {authRedirectOrigin} from '@/lib/auth/redirect-origin';
import {abortSignals} from '@/lib/cancellation';
import {createClient} from '@/lib/supabase/server';

export const engagementHeaders = {'Cache-Control': 'private, no-store'};

export function engagementError(status: number) {
  return Response.json({message_code: 'unknownFailure'}, {status, headers: engagementHeaders});
}

export function engagementRpcError(code: string | undefined) {
  return engagementError(code === '42501' ? 404 : code === 'PT429' ? 429 : code === '22023' ? 400 : 503);
}

export async function engagementClient(request: Request, claimedOwner?: unknown) {
  const origin = request.headers.get('origin');
  if (request.method !== 'GET' && (request.headers.get('sec-fetch-site') === 'cross-site' || (origin && !authRedirectOrigin(origin)))) {
    return engagementError(403);
  }
  const db = await createClient(abortSignals.any([request.signal, abortSignals.timeout(8000)]));
  const {data: {user}} = await db.auth.getUser();
  if (!user || user.is_anonymous) return engagementError(401);
  return belongsToAnother(claimedOwner, user.id) ? engagementError(403) : db;
}
