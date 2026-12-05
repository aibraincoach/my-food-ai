import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {mediaPathAllowed, type MediaFailure, type MediaPrincipal, type MediaResult, type MediaStore} from './types';

const MAX_LIST_PAGES = 100;
export function storageFailure(error: unknown): MediaFailure {
  const value = error as {statusCode?: unknown; status?: unknown; message?: unknown} | null;
  const statusCode = String(value?.statusCode ?? value?.status ?? '');
  return {kind: statusCode === '404' ? 'missing' : statusCode === '409' ? 'exists' : ['401','403'].includes(statusCode) ? 'denied' : 'failed',
    message: typeof value?.message === 'string' ? value.message : 'Media storage failed', statusCode, cause: error};
}
const denied = (): {data: null; error: MediaFailure} => ({data: null, error: {kind: 'denied', statusCode: '403', message: 'Media path is outside this principal'}});
const failed = (message: string): {data: null; error: MediaFailure} => ({data: null, error: {kind: 'failed', message}});

// No environment or admin client is loaded here. The caller supplies exactly
// the authenticated client it used before this boundary was introduced.
type StreamingContext = {origin: string; headers: Readonly<{apikey: string; Authorization: string}>; request?: typeof fetch};
export function userMediaStore(client: SupabaseClient, userId: string, streaming?: StreamingContext): MediaStore {
  if (streaming) {
    const token = streaming.headers.Authorization.match(/^Bearer (\S+)$/)?.[1];
    let subject: unknown;
    try {subject = JSON.parse(Buffer.from(token?.split('.')[1] ?? '', 'base64url').toString()).sub;} catch {throw Error('Invalid streaming media identity');}
    if (subject !== userId) throw Error('Streaming media identity does not match principal');
  }
  return supabaseMediaStore(client, {kind: 'user', userId}, streaming);
}
export function serviceMediaStore(client: SupabaseClient, streaming?: StreamingContext): MediaStore {
  return supabaseMediaStore(client, {kind: 'service'}, streaming);
}
function supabaseMediaStore(client: SupabaseClient, principal: MediaPrincipal,
  streaming?: StreamingContext,
): MediaStore {
  const identity = Object.freeze({...principal});
  if (identity.kind === 'user' && (!identity.userId || /[/\\\0]/.test(identity.userId))) throw Error('Invalid media principal');
  const allowed = (...paths: string[]) => paths.every(path => mediaPathAllowed(identity, path));
  if (streaming) {
    const base = new URL(streaming.origin);
    if (base.username || base.password || !(base.protocol === 'https:' || (base.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(base.hostname)))) throw Error('Unsafe media origin');
  }
  const bucket = () => client.storage.from('media');
  const outcome = <T>(data: T | null, error: unknown): MediaResult<T> => error ? {data: null, error: storageFailure(error)} : data === null ? failed('Media storage returned no data') : {data, error: null};
  return {
    principal: identity,
    async download(path, options) {
      if (!allowed(path)) return denied();
      const result = options?.signal ? await bucket().download(path, {}, {signal: options.signal}) : await bucket().download(path);
      return outcome(result.data, result.error);
    },
    async put(path, body, options) {
      if (!allowed(path)) return denied();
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
      const result = await bucket().remove(paths);
      return result.error ? {data: null, error: storageFailure(result.error)} : {data: null, error: null};
    },
    async signGet(path, expiresIn) {
      if (!allowed(path)) return denied();
      const result = await bucket().createSignedUrl(path, expiresIn);
      return outcome(result.data, result.error);
    },
    async signGetMany(paths, expiresIn) {
      // Reject the whole request before signing if any path is out of scope.
      if (!paths.every(path => allowed(path))) return denied();
      if (!paths.length) return {data: [], error: null};
      const result = await bucket().createSignedUrls(paths, expiresIn);
      return outcome(result.data, result.error);
    },
    async signPut(path, options) {
      if (!allowed(path)) return denied();
      const result = await bucket().createSignedUploadUrl(path, options.upsert ? {upsert: true} : undefined);
      return outcome(result.data, result.error);
    },
    async list(directory, options) {
      if (!allowed(directory + '/_')) return denied();
      if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 100) return failed('Invalid media page limit');
      let page = 0;
      if (options.cursor) {
        try {
          const cursor = JSON.parse(Buffer.from(options.cursor, 'base64url').toString());
          if (cursor.directory !== directory || cursor.limit !== options.limit || !Number.isInteger(cursor.page) || cursor.page < 1) return failed('Invalid media cursor');
          page = cursor.page;
        } catch { return failed('Invalid media cursor'); }
      }
      if (page >= MAX_LIST_PAGES) return failed('Media listing exceeded its page bound');
      const result = await bucket().list(directory, {limit: options.limit, offset: page * options.limit, sortBy: {column: 'name', order: 'asc'}});
      if (result.error) return {data: null, error: storageFailure(result.error)};
      if (!result.data) return failed('Media listing returned no data');
      if (result.data.some(entry => !allowed(directory + '/' + entry.name) || entry.name.includes('/'))) return failed('Invalid media entry');
      return {data: {entries: result.data.map(entry => ({name: entry.name, directory: !entry.id})),
        nextCursor: result.data.length < options.limit ? null : Buffer.from(JSON.stringify({directory, limit: options.limit, page: page + 1})).toString('base64url')}, error: null};
    },
    async get(path, {maxBytes, signal}) {
      if (!allowed(path)) return denied();
      if (!streaming) return failed('Streaming media context is required');
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) return failed('Invalid media byte bound');
      const base = new URL(streaming.origin);
      const url = new URL('/storage/v1/object/authenticated/media/' + path.split('/').map(encodeURIComponent).join('/'), base.origin);
      const response = await (streaming.request ?? fetch)(url, {headers: streaming.headers, signal, cache: 'no-store', redirect: 'error'});
      if (!response.ok) {
        let status = response.status;
        // Storage wraps an object miss in HTTP400. Read only this small error,
        // and never turn an auth400, malformed JSON or outage into a miss.
        if (status === 400 && response.body) {
          const reader = response.body.getReader(); let size = 0; const chunks: Uint8Array[] = [];
          try { for (;;) { const {done, value} = await reader.read(); if (done) break; size += value.byteLength; if (size > 4096) return failed('Media error body exceeds its bound'); chunks.push(value); }
            const value = JSON.parse(Buffer.concat(chunks).toString()) as {statusCode?: unknown};
            if (String(value.statusCode) === '404') status = 404;
          } catch { return failed('Unreadable media error response'); }
          finally { await reader.cancel().catch(() => {}); }
        } else await response.body?.cancel();
        return {data: null, error: storageFailure({statusCode: status, message: 'Media read failed'})};
      }
      if (Number(response.headers.get('content-length')) > maxBytes) { await response.body?.cancel(); return failed('Media body exceeds its byte bound'); }
      if (!response.body) return {data: response, error: null};
      const reader = response.body.getReader(); let size = 0;
      let abort: () => void;
      const detach = () => signal.removeEventListener('abort', abort);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          abort = () => {detach(); void reader.cancel(signal.reason).catch(() => {}); controller.error(signal.reason);};
          if (signal.aborted) abort(); else signal.addEventListener('abort', abort, {once: true});
        },
        async pull(controller) {
          try { signal.throwIfAborted(); const part = await reader.read(); signal.throwIfAborted(); if (part.done) {detach(); controller.close(); return;}
            size += part.value.byteLength; if (size > maxBytes) {await reader.cancel(); throw Error('Media body exceeds its byte bound');} controller.enqueue(part.value);
          } catch (error) {detach(); await reader.cancel().catch(() => {}); controller.error(error);}
        },
        cancel(reason) {detach(); return reader.cancel(reason);},
      }, {highWaterMark: 0});
      const headers = new Headers(response.headers);
      // Fetch exposes decoded bytes, so encoded length/encoding no longer apply.
      headers.delete('content-length'); headers.delete('content-encoding');
      return {data: new Response(body, {status: response.status, statusText: response.statusText, headers}), error: null};
    },
  };
}
