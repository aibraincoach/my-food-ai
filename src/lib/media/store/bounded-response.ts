import 'server-only';
import {MediaFailure, type MediaResult} from './types';

export function boundedMediaResponse(response: Response, maxBytes: number, signal: AbortSignal, decoded: boolean): Promise<MediaResult<Response>> {
  return bound();
  async function bound(): Promise<MediaResult<Response>> {
    const failed = (message: string): MediaResult<Response> => ({data:null,error:new MediaFailure('failed',message)});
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
      if (decoded) {headers.delete('content-length'); headers.delete('content-encoding');}
      return {data: new Response(body, {status: response.status, statusText: response.statusText, headers}), error: null};
  }
}
