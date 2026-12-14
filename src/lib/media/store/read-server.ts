import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {abortSignals} from '@/lib/cancellation';
import {MAX_AVATAR_UPLOAD_BYTES} from '@/lib/profile/avatar';
import {MediaFailure, mediaPathAllowed, type MediaObjects, type MediaResult, type MediaStore, type SignedMediaEntry} from './types';
import {serviceMediaStore,streamingUserMediaStore} from './supabase-server';
import {configuredR2MediaStore} from './write-server';
import {mediaReadsUseR2} from './read-mode';

const outside = () => new MediaFailure('denied', 'Media path is outside this principal', {statusCode: '403'});
type Reads = Pick<MediaStore, 'get' | 'download' | 'signGet' | 'signGetMany' | 'list'>;

/** Serving reads. In r2 read mode every read of `store` goes to R2, under
 * store's own principal; writes stay on store. There is no Supabase read and no
 * fallback: a missing R2 object is an error. Write-path reads of a fresh upload
 * (photo-loader, attach-photo, pack-photo-upload, label read) do not use this. */
export async function withR2Reads<T extends MediaObjects>(store: T): Promise<T & Pick<MediaStore, 'get'>> {
  if (!mediaReadsUseR2()) return store as T & Pick<MediaStore, 'get'>;
  const r2 = await configuredR2MediaStore();
  const principal = store.principal;
  const ok = (path: string) => mediaPathAllowed(principal, path);
  const refuse = <V>(): Promise<MediaResult<V>> => Promise.resolve({data: null, error: outside()});
  const reads: Reads = {
    get: (path, options) => ok(path) ? r2.get(path, options) : refuse(),
    download: (path, options) => ok(path) ? r2.download(path, options) : refuse(),
    signGet: (path, expiresIn) => ok(path) ? r2.signGet(path, expiresIn) : refuse(),
    async signGetMany(paths, expiresIn) {
      // As the Supabase store does: a foreign path is denied without a request.
      const permitted = paths.filter(ok);
      const signed = permitted.length ? await r2.signGetMany(permitted, expiresIn) : {data: [] as SignedMediaEntry[], error: null};
      if (signed.error) return signed;
      let index = 0;
      return {data: paths.map(path => ok(path) ? signed.data[index++] : {path, signedUrl: null, error: outside().message, failureKind: 'denied' as const}), error: null};
    },
    list: (directory, options) => ok(`${directory}/_`) ? r2.list(directory, options) : refuse(),
  };
  return {
    ...reads, principal,
    put: store.put.bind(store), copy: store.copy.bind(store), remove: store.remove.bind(store), signPut: store.signPut.bind(store),
  } as unknown as T & Pick<MediaStore, 'get'>;
}

/** The signed-in owner's own objects, for owner-only routes (mask, deleted preview). */
export async function ownerMediaReader(db: SupabaseClient, owner: string) {
  const {data: {session}} = await db.auth.getSession();
  if (!session?.access_token || session.user.id !== owner) return null;
  const origin = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const apikey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!origin || !apikey) throw Error('Media read configuration is incomplete');
  return withR2Reads(streamingUserMediaStore(db, owner, {origin, headers: {apikey, Authorization: `Bearer ${session.access_token}`}}));
}

/** Called only after the route's avatar access checks. */
export async function downloadAuthorizedAvatar(db: SupabaseClient, path: string, requestSignal: AbortSignal): Promise<MediaResult<Blob>> {
  const store = await withR2Reads(serviceMediaStore(db));
  return store.download(path, {maxBytes: MAX_AVATAR_UPLOAD_BYTES, signal: abortSignals.any([requestSignal, abortSignals.timeout(8000)])});
}
