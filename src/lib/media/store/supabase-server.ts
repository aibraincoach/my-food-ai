import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {supabaseOperations, storageFailure, denied, failed} from './supabase-operations';
import {mediaPathAllowed, type MediaStore} from './types';
import {userMediaStore} from './supabase';

type StreamingContext = {origin: string; headers: Readonly<{apikey: string; Authorization: string}>; request?: typeof fetch};
export function streamingUserMediaStore(client: SupabaseClient, userId: string, streaming: StreamingContext): MediaStore {
  // Wiring check only: signature/expiry authentication remains with the route
  // and the supplied session client's RLS, never this unverified JWT hint.
  const token = streaming.headers.Authorization.match(/^Bearer (\S+)$/)?.[1];
  let subject: unknown;
  try {subject = JSON.parse(atob((token?.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/'))).sub;} catch {throw Error('Invalid streaming media identity');}
  if (subject !== userId) throw Error('Streaming media identity does not match principal');
  return withStreaming(userMediaStore(client, userId), streaming);
}
export function serviceMediaStore(client: SupabaseClient, streaming?: StreamingContext): MediaStore {
  return withStreaming(supabaseOperations(client, {kind: 'service'}), streaming);
}
function withStreaming(store: Omit<MediaStore, 'get'>, streaming?: StreamingContext): MediaStore {
  if (streaming) {
    const base = new URL(streaming.origin);
    if (base.username || base.password || !(base.protocol === 'https:' || (base.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(base.hostname)))) throw Error('Unsafe media origin');
  }
  const allowed = (path: string) => mediaPathAllowed(store.principal, path);
  return {...store,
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
            const bytes = new Uint8Array(size); let offset = 0;
            for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.byteLength;}
            const value = JSON.parse(new TextDecoder().decode(bytes)) as {statusCode?: unknown};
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
