import sharp from 'sharp';
import {MAX_ORIGINAL_PHOTO_PIXELS} from '@/lib/media/photo-limits';

export const MAX_FEED_SOURCE_BYTES = 4 * 1024 * 1024;
// Chosen limit for original downloads; larger files use the signed-original fallback.
export const MAX_ORIGINAL_SOURCE_BYTES = 8 * 1024 * 1024;
export const SHARP_FEED_BOXES = {'v2-1040.webp': 1040, 'v2-1560.webp': 1560} as const;
export type SharpVariant = keyof typeof SHARP_FEED_BOXES;
let active = 0;
export const MAX_PHOTO_WAIT_MS = 8000;
export const MAX_PHOTO_WAITERS = 64;
type PhotoWaiter = {grant: () => void};
const photoWaiters: PhotoWaiter[] = [];
function takePhotoSlot(): () => void {
  active++;
  let released = false;
  return () => {
    if (released) return;
    released = true;active--;
    if (active < 4) photoWaiters.shift()?.grant();
  };
}
// Legacy JPEG callers keep their immediate overload response; queued sharp
// copies retain FIFO priority and share the same four-transform bound.
export function reserveFeedPhoto(): (() => void) | null {
  return active >= 4 || photoWaiters.length ? null : takePhotoSlot();
}
export async function waitForFeedPhoto(signal: AbortSignal): Promise<() => void> {
  signal.throwIfAborted();
  const immediate = reserveFeedPhoto();
  if (immediate) return immediate;
  if (photoWaiters.length >= MAX_PHOTO_WAITERS) throw Error('Photo queue full');
  return new Promise((resolve,reject) => {
    const remove = () => {const index=photoWaiters.indexOf(waiter);if(index>=0)photoWaiters.splice(index,1);};
    const clean = () => {clearTimeout(timer);signal.removeEventListener('abort',abort);};
    const abort = () => {remove();clean();reject(signal.reason);};
    const waiter: PhotoWaiter = {grant: () => {clean();resolve(takePhotoSlot());}};
    const timer = setTimeout(() => {remove();clean();reject(Error('Photo queue wait exceeded'));}, MAX_PHOTO_WAIT_MS);
    photoWaiters.push(waiter);signal.addEventListener('abort',abort,{once:true});
  });
}
export function feedPhotoPath(path: unknown, owner: string, post: string): string | null {
  if (typeof path !== 'string' || !path.startsWith(`${owner}/${post}/`)) return null;
  const name = path.slice(`${owner}/${post}/`.length);
  if (!/^[a-zA-Z0-9_-]+\.jpg$/.test(name)) return null;
  return path.replace(/\.jpg$/, '.feed.jpg');
}
export async function readFeedSource(response: Response, limit = MAX_FEED_SOURCE_BYTES): Promise<Buffer> {
  if (!response.ok || !response.body) throw new Error('Source unavailable');
  const length = Number(response.headers.get('content-length'));
  if (length > limit) { await response.body.cancel(); throw new Error('Source too large'); }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw new Error('Source too large');
      chunks.push(value);
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  const source = Buffer.concat(chunks);
  if (source.length < 3 || source[0] !== 0xff || source[1] !== 0xd8 || source[2] !== 0xff) throw new Error('Expected JPEG');
  return source;
}
// Current feed copy: enough pixels for a 3x phone, capped at1920px.
export async function resizeFeedPhoto(source: Buffer): Promise<Buffer> {
  const transform = (quality: number) => sharp(source,{limitInputPixels:4_000_000,failOn:'error'})
    .timeout({seconds:1}).rotate().resize({width:1920,height:1920,fit:'inside',withoutEnlargement:true})
    .webp({quality,effort:3}).toBuffer();
  const output=await transform(76);
  return output.length<=220_000?output:transform(64);
}

// Density-specific copies read the original, independently of the legacy feed JPEG.
export async function resizeSharpPhoto(source: Buffer, box: number): Promise<Buffer> {
  const output = await sharp(source, {limitInputPixels: MAX_ORIGINAL_PHOTO_PIXELS, failOn: 'error'})
    .timeout({seconds: 3}).rotate().resize({width: box, height: box, fit: 'inside', withoutEnlargement: true})
    .webp({quality: box === 320 ? 32 : 68, effort: 3}).toBuffer();
  if (output.length > 600_000) throw new Error('Sharp copy too large');
  return output;
}
