import type {SupabaseClient} from '@supabase/supabase-js';
import {normalizeHandle,HANDLE_MAX_LENGTH} from './handle';

// The caller supplies the authenticated user's ID, never a submitted ID.
export async function saveFirstHandle(db: SupabaseClient, userId: string, value: string): Promise<string | null> {
  const handle = normalizeHandle(value);
  if (!handle) return `Enter a handle of 1 to ${HANDLE_MAX_LENGTH} characters.`;
  try {
    const {data, error} = await db.from('profiles').select('id').eq('id', userId).maybeSingle();
    if (error) throw error;
    if (data) return null; // This step cannot edit an already-created profile.
    const {error: insertError} = await db.from('profiles').insert({id: userId, handle});
    if (insertError?.code === '23505') return 'That handle is taken. Choose another.';
    if (insertError) throw insertError;
    return null;
  } catch {
    return 'Your handle could not be saved. Try again.';
  }
}

export function firstHandleFailureKey(message:string):'handleLength'|'takenHandle'|'handleFailure'{
 if(message===`Enter a handle of 1 to ${HANDLE_MAX_LENGTH} characters.`)return 'handleLength';
 if(message==='That handle is taken. Choose another.')return 'takenHandle';
 return 'handleFailure';
}
