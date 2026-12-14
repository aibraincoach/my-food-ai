import type { SupabaseClient } from "@supabase/supabase-js";
import {userMediaStore} from './store/supabase';

export interface SignedUpload {
  position: number;
  originalPath: string;
  feedPath: string;
  originalSignedUrl: string | null;
  feedSignedUrl: string | null;
  originalToken: string | null;
  feedToken: string | null;
}

// Signed upload URLs under media/{uid}/{post}/ for both JPEGs of each shot.
// The caller supplies the authenticated owner and verified post/reservation scope.
// Storage RLS also enforces the first path folder when the capability is minted.
export async function signShotUploads(
  supabase: SupabaseClient,
  userId: string,
  postId: string,
  positions: number[],
  options: { upsert: boolean; generation?: string }
): Promise<SignedUpload[]> {
  const store = userMediaStore(supabase, userId);
  const directory = options.generation
    ? `${userId}/${postId}/photos/${options.generation}`
    : `${userId}/${postId}`;
  const sign = async (path: string) => {
    const {data, error} = await store.signPut(path, {upsert: options.upsert});
    if (data) return data;
    // The uploader compares existing bytes against its encoded blob before publication.
    if (options.generation && error?.kind === 'exists') return null;
    throw Error(error?.message ?? 'Upload signing failed.');
  };
  const out: SignedUpload[] = [];
  for (const position of positions) {
    const originalPath = `${directory}/${position}.jpg`;
    const feedPath = `${directory}/${position}.feed.jpg`;
    const [original, feed] = await Promise.all([sign(originalPath), sign(feedPath)]);
    out.push({
      position, originalPath, feedPath,
      originalSignedUrl: original?.signedUrl ?? null,
      feedSignedUrl: feed?.signedUrl ?? null,
      originalToken: original?.token ?? null,
      feedToken: feed?.token ?? null,
    });
  }
  return out;
}
