import {abortSignals} from '@/lib/cancellation';
import {configuredR2MediaStore} from '@/lib/media/store/write-server';

const headers = (status: number) => ({status, headers: {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}});

/** Our own map tiles, stored in R2 under map-tiles/{z}/{x}/{y}.png.
 * Same origin only: no outside map service is ever contacted. */
export async function GET(request: Request, context: {params: Promise<{z: string; x: string; y: string}>}) {
  try {
    const {z, x, y} = await context.params;
    if (!/^\d{1,2}$/.test(z) || !/^\d{1,7}$/.test(x) || !/^\d{1,7}$/.test(y)) return new Response(null, headers(404));
    const zoom = Number(z), column = Number(x), row = Number(y);
    if (zoom < 0 || zoom > 18 || column >= 2 ** zoom || row >= 2 ** zoom) return new Response(null, headers(404));
    const store = await configuredR2MediaStore();
    const result = await store.get(`map-tiles/${zoom}/${column}/${row}.png`, {
      maxBytes: 2 * 1024 * 1024,
      signal: abortSignals.any([request.signal, abortSignals.timeout(5000)]),
    });
    if (result.error) return new Response(null, headers(result.error.kind === 'missing' ? 404 : 503));
    return new Response(result.data.body, {
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new Response(null, headers(503));
  }
}
