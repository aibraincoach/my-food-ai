import {basemapObject, parseBasemapLayer, parseRange, readBasemapRange} from '@/lib/map/basemap';

// One same-origin address for the two PMTiles basemap files in our R2 bucket
// (map/world-z6-<date>.pmtiles and map/detail-z14-<date>.pmtiles). Byte ranges
// are passed through to our storage; no outside map host is contacted.

const HEADERS = {'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff'};
const empty = (status: number, extra: Record<string, string> = {}) => new Response(null, {status, headers: {...HEADERS, ...extra}});

export async function HEAD(request: Request, context: {params: Promise<{layer: string}>}) {
  try {
    const {layer: raw} = await context.params;
    const layer = parseBasemapLayer(raw);
    if (!layer) return empty(404);
    const object = await basemapObject(layer);
    if (!object) return empty(404);
    const range = parseRange(request.headers.get('range'), object.size);
    if (range === 'invalid') return empty(416, {'Content-Range': `bytes */${object.size}`});
    const start = range ? range.start : 0;
    const end = range ? range.end : object.size - 1;
    const length = object.size === 0 ? 0 : end - start + 1;
    return new Response(null, {
      status: range ? 206 : 200,
      headers: {
        ...HEADERS,
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(length),
        ...(range ? {'Content-Range': `bytes ${start}-${end}/${object.size}`} : {}),
      },
    });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') return empty(503);
    return empty(503);
  }
}

export async function GET(request: Request, context: {params: Promise<{layer: string}>}) {
  try {
    const {layer: raw} = await context.params;
    const layer = parseBasemapLayer(raw);
    if (!layer) return empty(404);
    const object = await basemapObject(layer);
    if (!object) return empty(404);
    const range = parseRange(request.headers.get('range'), object.size);
    if (range === 'invalid') return empty(416, {'Content-Range': `bytes */${object.size}`});
    const result = await readBasemapRange(layer, range, object);
    if (!result) return empty(404);
    const start = range ? range.start : 0;
    const end = range ? range.end : object.size - 1;
    const length = object.size === 0 ? 0 : end - start + 1;
    return new Response(result.body, {
      status: range ? 206 : 200,
      headers: {
        ...HEADERS,
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(length),
        ...(range ? {'Content-Range': `bytes ${start}-${end}/${object.size}`} : {}),
      },
    });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') return empty(503);
    return empty(503);
  }
}
