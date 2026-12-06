import type {SupabaseClient} from '@supabase/supabase-js';
import {supabaseOperations} from './supabase-operations';
import type {MediaStore} from './types';
import {mediaTokenSubject} from './identity';

// Today's browser Feed signs with its existing session client. This entry point
// cannot construct a service store or accept privileged streaming headers.
// The supplied client must be this user's session client; path checks do not
// authenticate the client or turn an admin client into a user session.
export function userMediaStore(client: SupabaseClient, userId: string): Omit<MediaStore, 'get'> {
  return supabaseOperations(client, {kind: 'user', userId});
}
export async function sessionMediaStore(client: SupabaseClient): Promise<Omit<MediaStore, 'get'>> {
  const {data: {session}} = await client.auth.getSession();
  if (!session?.user.id) throw Error('Media session is required');
  if (mediaTokenSubject(session.access_token) !== session.user.id) throw Error('Media session identity does not match token');
  return userMediaStore(client, session.user.id);
}
