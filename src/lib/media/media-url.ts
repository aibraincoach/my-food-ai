import {PrivateMediaUrlCache} from "./read-cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import {userMediaStore} from './store/supabase';

const readUrls=new PrivateMediaUrlCache();
const FEED_URL_TTL_SECONDS = 3600;

// One-hour signed read URL for a feed copy, rendered in a plain <img>.
export async function feedCopyUrl(
  supabase: SupabaseClient,
  feedPath: string,
  ownerId: string
): Promise<string> {
  return readUrls.get(ownerId,feedPath,async()=>{
  const { data, error } = await userMediaStore(supabase, ownerId)
    .signGet(feedPath, FEED_URL_TTL_SECONDS);
  if (error || !data) {
    throw new Error(error?.message ?? "media-url: signed read URL failed.");
  }
  return data.signedUrl;
  });
}
