const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Immutable media identity keeps the private worker cache correct when a
// photo is removed or replaced. This module is also safe in browser bundles.
export function publicPhotoUrl(media: string, secret: string, width: 320 | 640 | 1080 | 1200 | 1600): string {
  return `/p/${media}_${secret}_v2_${width}.webp`;
}
// With the photo's secret the address is the permanent public one; without it, the signed-in route.
export function smallFeedPhotoUrl(owner: string, post: string, media: string, secret?: string | null, width: 320 | 640 | 1080 | 1200 | 1600 = 1080): string | null {
  if (secret && /^[0-9a-f]{32}$/.test(secret) && UUID.test(media)) return publicPhotoUrl(media, secret, width);
  return [owner, post, media].every(value => UUID.test(value))
    ? `/api/media/feed/${owner}/${post}/${media}/sharp-v2-1080.webp` : null;
}
// #1848: the one rule for which photo address a reader gets. The poster always
// gets the owner address for their own photos, whatever the audience: the public
// address refuses a photo (404) until its safety screening is clean, while the
// owner route serves the poster's own photo at once. Everyone else keeps the
// public address for an Everyone meal and the signed-in owner route otherwise.
export function viewerPhotoUrl({owner, viewer, post, media, audience, secret, publicWidth = 1080}: {
  owner: string; viewer?: string | null; post: string; media: string;
  audience?: string | null; secret?: string | null; publicWidth?: 320 | 640 | 1080 | 1200 | 1600;
}): string | null {
  const own = Boolean(viewer) && owner === viewer;
  return smallFeedPhotoUrl(owner, post, media, !own && audience === 'everyone' ? secret : null, publicWidth);
}

// Later sharp candidates use the immutable media identity.
export function feedPhotoSrcSet(url: string | null | undefined): string | undefined {
  const open = url?.match(/^(\/p\/[0-9a-f-]{36}_[0-9a-f]{32}_v2)_1080\.webp$/);
  if (open) return `${open[1]}_640.webp 640w, ${open[1]}_1080.webp 1080w, ${open[1]}_1200.webp 1200w, ${open[1]}_1600.webp 1600w`;
  const owned = url?.match(/^(\/api\/media\/feed\/[^/]+\/[^/]+\/[^/]+\/sharp-v2)-1080\.webp$/);
  if (!owned) return undefined;
  return `${owned[1]}-640.webp 640w, ${owned[1]}-1080.webp 1080w, ${owned[1]}-1200.webp 1200w, ${owned[1]}-1600.webp 1600w`;
}

// The fast server copy, feed card and initial preload select one fixed file.
export const FEED_PHOTO_SIZES = '(min-width: 1024px) 520px, 100vw';
export function firstPhotoSources(url: string): {src: string; srcSet?: string; sizes?: string} {
  const src = url.replace(/^(\/p\/[0-9a-f-]{36}_[0-9a-f]{32}_v2)_1080\.webp$/, '$1_320.webp').replace(/^(\/api\/media\/feed\/[^/]+\/[^/]+\/[^/]+\/sharp-v2)-1080\.webp$/, '$1-320.webp');
  return {src};
}

let priorityRegistered = false;
let settleFirstPhoto!: () => void;
export const firstPhotoSettled = new Promise<void>(resolve => { settleFirstPhoto = resolve; });
export function registerFirstPhoto(): void { priorityRegistered = true; }
export function finishFirstPhoto(): void { settleFirstPhoto(); }
// Called at load, after priority readers have registered during their render.
export function settleWithoutFirstPhoto(): boolean {
  const serverPhoto = Array.from(document.querySelectorAll<HTMLImageElement>('img[data-first-photo]'))
    .some(image => !image.closest('[data-fast-feed-seed]'));
  if (priorityRegistered || serverPhoto) return false;
  settleFirstPhoto();
  return true;
}

const sharpPhotos = new Map<string, Promise<HTMLImageElement>>();
function sharpPhoto(url: string): Promise<HTMLImageElement> {
  let pending = sharpPhotos.get(url);
  if (!pending) {
    pending = new Promise<void>(resolve => {
      const idle = () => {
        if ('requestIdleCallback' in window) window.requestIdleCallback(() => resolve(), {timeout: 3000});
        else setTimeout(resolve, 0);
      };
      if (document.readyState === 'complete') idle();
      else window.addEventListener('load', idle, {once: true});
    }).then(async () => {
      const copy = new Image();
      copy.crossOrigin = 'anonymous'; copy.fetchPriority = 'high';
      copy.sizes = FEED_PHOTO_SIZES; copy.srcset = feedPhotoSrcSet(url) ?? ''; copy.src = url;
      await copy.decode(); return copy;
    });
    // Only the current first photo needs a decoded sharp bitmap retained.
    sharpPhotos.clear(); sharpPhotos.set(url, pending);
  }
  return pending;
}

// The temporary server seed is replaced by the real feed. Only the visible
// mounted feed image upgrades, after its small first frame has actually painted.
export async function firstPhotoUpgrade(url: string, image: HTMLImageElement, signal: AbortSignal): Promise<string | null> {
  if (image.closest('[data-fast-feed-seed]')) return null;
  if (signal.aborted || !image.isConnected) return null;
  try {
    const sharp = sharpPhoto(url);
    // Start the sharp fetch on the existing load/idle trigger, independently of
    // the small frame. Attach rejection handling immediately while it paints.
    const decodedSharp = sharp.then(copy => ({copy}), error => ({error}));
    const visible = () => {
      const rect = image.getBoundingClientRect();
      return image.isConnected && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight && getComputedStyle(image).visibility !== 'hidden';
    };
    const waitVisible = () => new Promise<boolean>(resolve => {
      const observer = new IntersectionObserver(() => { if (visible()) finish(true); });
      const finish = (value: boolean) => { observer.disconnect(); signal.removeEventListener('abort', abort); resolve(value); };
      const abort = () => finish(false);
      signal.addEventListener('abort', abort, {once: true}); observer.observe(image);
    });
    const paintSmall = async () => {
      while (!signal.aborted && image.isConnected) {
        if (!await waitVisible()) return false;
        await image.decode();
        if (signal.aborted) return false;
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        if (!signal.aborted && visible()) return true;
      }
      return false;
    };
    if (!await paintSmall()) return null;
    const result = await decodedSharp;
    if ('error' in result) throw result.error;
    if (signal.aborted || (!visible() && !await paintSmall())) return null;
    const srcset = feedPhotoSrcSet(url) ?? '';
    // The decoded browser-selected candidate uses the same responsive selection
    // as the visible box. Do not swap an unverified or differently sized bitmap.
    const candidates = (srcset ? srcset.split(',').map(candidate => candidate.trim().split(' ')[0]) : [url])
      .map(candidate => new URL(candidate, document.baseURI).href);
    if (result.copy.sizes !== FEED_PHOTO_SIZES || result.copy.srcset !== srcset || !candidates.includes(result.copy.currentSrc)) {
      throw new Error('Sharp photo candidate does not match the visible image');
    }
    // MealPhoto mounts this decoded candidate over the unchanged soft bitmap.
    return result.copy.currentSrc;
  } catch (error) {
    if (!signal.aborted) settleFirstPhoto();
    throw error;
  }
}
