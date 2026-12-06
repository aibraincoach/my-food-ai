import type {SupabaseClient} from '@supabase/supabase-js';
import {mediaPathAllowed, validMediaCacheControl, validMediaLifetime, MAX_MEDIA_REMOVE_BATCH, MediaFailure, type MediaPrincipal, type MediaResult, type MediaStore, type SignedMediaEntry} from './types';
import {encodeMediaCursor,decodeMediaCursor} from './cursor';

const MAX_LIST_PAGES = 100;
export function storageFailure(error: unknown): MediaFailure {
  const value = error as {statusCode?: unknown; status?: unknown; message?: unknown} | null;
  const statusCode = String(value?.statusCode ?? value?.status ?? '');
  return new MediaFailure(statusCode === '404' ? 'missing' : statusCode === '409' ? 'exists' : ['401','403'].includes(statusCode) ? 'denied' : 'failed',
    typeof value?.message === 'string' ? value.message : 'Media storage failed', {statusCode, cause: error});
}
export const denied = (): {data: null; error: MediaFailure} => ({data: null, error: new MediaFailure('denied', 'Media path is outside this principal', {statusCode: '403'})});
export const failed = (message: string): {data: null; error: MediaFailure} => ({data: null, error: new MediaFailure('failed', message)});


// Internal shared SDK operations; no credentials or client creation.
export function supabaseOperations(client: SupabaseClient, principal: MediaPrincipal): Omit<MediaStore, 'get'> {
  const identity = Object.freeze({...principal});
  if (identity.kind === 'user' && (!identity.userId || /[/\\\0]/.test(identity.userId))) throw Error('Invalid media principal');
  const allowed = (...paths: string[]) => paths.every(path => mediaPathAllowed(identity, path));
  const bucket = () => client.storage.from('media');
  const outcome = <T>(data: T | null, error: unknown): MediaResult<T> => error ? {data: null, error: storageFailure(error)} : data === null ? failed('Media storage returned no data') : {data, error: null};
  return {
    principal: identity,
    async download(path, options) {
      if (!allowed(path)) return denied();
      if (options?.maxBytes !== undefined && (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 1)) return failed('Invalid media byte bound');
      const result = options?.signal ? await bucket().download(path, {}, {signal: options.signal}) : await bucket().download(path);
      // The SDK has already buffered this Blob. Use server get() for a transfer
      // bound; this optional post-read check does not cap download memory.
      if (result.data && options?.maxBytes !== undefined && result.data.size > options.maxBytes) return failed('Media body exceeds its post-read byte bound');
      return outcome(result.data, result.error);
    },
    async put(path, body, options) {
      if (!allowed(path)) return denied();
      if (!validMediaCacheControl(options.cacheControl)) return failed('Invalid media cache-control seconds');
      const result = await bucket().upload(path, body, options);
      return result.error ? {data: null, error: storageFailure(result.error)} : {data: {path}, error: null};
    },
    async copy(source, destination) {
      if (!allowed(source, destination)) return denied();
      const result = await bucket().copy(source, destination);
      return result.error ? {data: null, error: storageFailure(result.error)} : {data: {path: destination}, error: null};
    },
    async remove(paths) {
      if (!paths.every(path => allowed(path))) return denied();
      if (!paths.length) return {data: null, error: null};
      if (paths.length > MAX_MEDIA_REMOVE_BATCH) return failed('Media removal exceeds its batch bound');
      const result = await bucket().remove(paths);
      return result.error ? {data: null, error: storageFailure(result.error)} : {data: null, error: null};
    },
    async signGet(path, expiresIn) {
      if (!allowed(path)) return denied();
      if (!validMediaLifetime(expiresIn)) return failed('Invalid media capability lifetime');
      const result = await bucket().createSignedUrl(path, expiresIn);
      return outcome(result.data, result.error);
    },
    async signGetMany(paths, expiresIn) {
      if (!validMediaLifetime(expiresIn)) return failed('Invalid media capability lifetime');
      if (!paths.length) return {data: [], error: null};
      // Keep valid photos visible when one stored path is malformed/foreign.
      // All permitted paths still share one SDK request, in their input order.
      const permitted = paths.filter(path => allowed(path));
      const result = permitted.length ? await bucket().createSignedUrls(permitted, expiresIn) : {data: [], error: null};
      if (result.error) return {data: null, error: storageFailure(result.error)};
      if (!result.data || result.data.length !== permitted.length) return failed('Media signing returned an incomplete batch');
      if (permitted.length === paths.length) return {data: result.data, error: null};
      let index = 0;
      const entries: SignedMediaEntry[] = paths.map(path => allowed(path) ? result.data![index++] : {path, signedUrl: null, error: 'Media path is outside this principal', failureKind: 'denied'});
      return {data: entries, error: null};
    },
    async signPut(path, options) {
      if (!allowed(path)) return denied();
      // Supabase upload capabilities have a fixed 7200-second TTL.
      if (!validMediaLifetime(options.expiresIn ?? 7200) || (options.expiresIn !== undefined && options.expiresIn !== 7200)) return failed('Unsupported upload capability lifetime');
      const result = await bucket().createSignedUploadUrl(path, options.upsert ? {upsert: true} : undefined);
      return outcome(result.data, result.error);
    },
    async list(directory, options) {
      if (!allowed(directory + '/_')) return denied();
      if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 100) return failed('Invalid media page limit');
      let page = 0;
      if (options.cursor) {
        try {
          const cursor = decodeMediaCursor(options.cursor);
          if (cursor.directory !== directory || cursor.limit !== options.limit || !Number.isInteger(cursor.page) || Number(cursor.page) < 1) return failed('Invalid media cursor');
          page = Number(cursor.page);
        } catch { return failed('Invalid media cursor'); }
      }
      if (page >= MAX_LIST_PAGES) return failed('Media listing exceeded its page bound');
      const result = await bucket().list(directory, {limit: options.limit, offset: page * options.limit, sortBy: {column: 'name', order: 'asc'}});
      if (result.error) return {data: null, error: storageFailure(result.error)};
      if (!result.data) return failed('Media listing returned no data');
      if (result.data.some(entry => !allowed(directory + '/' + entry.name) || entry.name.includes('/'))) return failed('Invalid media entry');
      return {data: {entries: result.data.map(entry => ({name: entry.name, directory: !entry.id})),
        nextCursor: result.data.length < options.limit ? null : encodeMediaCursor({directory, limit: options.limit, page: page + 1})}, error: null};
    },
  };
}
