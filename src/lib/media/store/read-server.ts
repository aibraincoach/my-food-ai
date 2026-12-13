import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {abortSignals} from '@/lib/cancellation';
import {MAX_AVATAR_UPLOAD_BYTES} from '@/lib/profile/avatar';
import {createAdminClient} from '@/lib/supabase/admin';
import {selectedMediaForRequest} from '../selected-store';
import {MediaFailure, mediaPathAllowed, type MediaResult, type MediaStore} from './types';
import {serviceMediaStore,streamingUserMediaStore} from './supabase-server';
import {configuredR2MediaStore} from './write-server';

export function mediaReadsUseR2(): boolean {
  const mode = process.env.MEDIA_READ_MODE ?? 'supabase';
  if (mode === 'supabase') return false;
  if (mode === 'r2') return true;
  throw Error('Invalid media read mode');
}

/** The caller has already authorized the requested object or derived variant. */
export async function authorizedR2Read(db: SupabaseClient, primary: MediaStore, signal: AbortSignal): Promise<MediaStore['get']> {
  signal.throwIfAborted();
  const catalog = primary.principal.kind === 'service' ? db : createAdminClient(signal);
  const selected = selectedMediaForRequest(catalog, {supabase: primary, r2: await configuredR2MediaStore()});
  return (path, options) => {
    if (!mediaPathAllowed(primary.principal, path)) {
      return Promise.resolve({data: null, error: new MediaFailure('denied', 'Unauthorized media path')});
    }
    return selected.read(path, options);
  };
}

export async function authorizedOwnerR2Read(db: SupabaseClient, owner: string, signal: AbortSignal) {
  const {data: {session}} = await db.auth.getSession();
  if (!session?.access_token || session.user.id !== owner) return null;
  const origin = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const apikey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!origin || !apikey) throw Error('Primary media read configuration is incomplete');
  const headers = {apikey, Authorization: `Bearer ${session.access_token}`};
  const primary = streamingUserMediaStore(db, owner, {origin, headers});
  return authorizedR2Read(db, primary, signal);
}

export async function downloadAuthorizedAvatar(db: SupabaseClient, path: string, requestSignal: AbortSignal): Promise<MediaResult<Blob>> {
  if (!mediaReadsUseR2()) return serviceMediaStore(db).download(path);

  const origin = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const token = process.env.SUPABASE_SECRET_KEY;
  if (!origin || !token) throw Error('Primary media read configuration is incomplete');
  const signal = abortSignals.any([requestSignal, abortSignals.timeout(8000)]);
  const headers = {apikey: token, Authorization: `Bearer ${token}`};
  const primary = serviceMediaStore(db, {origin, headers});
  const read = await authorizedR2Read(db, primary, signal);
  const result = await read(path, {maxBytes: MAX_AVATAR_UPLOAD_BYTES, signal});
  if (result.error) return {data: null, error: result.error};
  return {data: await result.data.blob(), error: null};
}
