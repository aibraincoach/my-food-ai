import {PrivateMediaUrlCache} from "./read-cache";
import type {MediaObjects} from './store/types';

const readUrls=new PrivateMediaUrlCache();
const FEED_URL_TTL_SECONDS = 3600;

// One-hour signed read URL for a feed copy, rendered in a plain <img>.
export async function feedCopyUrl(
  store: MediaObjects,
  feedPath: string,
  ownerId: string
): Promise<string> {
  // Check before the cache lookup too: a cached capability must not bypass the
  // viewer scope. Shared meal photos use the existing authorized server routes.
  if (store.principal.kind === 'user' && store.principal.userId !== ownerId) throw Error('Media viewer does not own this cache scope');
  return readUrls.get(ownerId,feedPath,async()=>{
  const { data, error } = await store.signGet(feedPath, FEED_URL_TTL_SECONDS);
  if (error || !data) {
    throw new Error(error?.message ?? "media-url: signed read URL failed.");
  }
  return data.signedUrl;
  });
}
