import {cache} from 'react';
import {notFound} from 'next/navigation';
import {createClient} from '@/lib/supabase/server';

/** Verify the session and role before an admin consumer creates a service client.
 * React cache shares this check only within the current server render/request. */
export const requireOwner = cache(async (signal?:AbortSignal) => {
  const client = await createClient(signal);
  const {data: {user}, error: authError} = await client.auth.getUser();
  if (authError || !user) notFound();
  let query=client.from('profiles').select('role').eq('id',user.id);
  if(signal)query=query.abortSignal(signal);
  const {data:profile,error}=await query.maybeSingle();
  if (error || !['admin','owner'].includes(profile?.role??'')) notFound();
  return {client, user,role:profile!.role};
});

/** Actual console owner; ordinary admins retain read access, never grants. */
export async function requireConsoleOwner(signal?:AbortSignal){const actor=await requireOwner(signal);if(actor.role!=='owner')notFound();return actor;}
