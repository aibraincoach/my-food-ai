import {abortSignals} from '@/lib/cancellation';
import {MAX_ORIGINAL_PHOTO_BYTES} from '@/lib/media/photo-limits';
import {authorizedOwnerR2Read} from '@/lib/media/store/read-server';
import {mediaReadsUseR2} from '@/lib/media/store/read-mode';
import {mediaReadFailureStatus} from '@/lib/media/store/types';
import {deletedThumbnailPath} from '@/lib/posts/deleted';
import {isUuid} from '@/lib/posts/items';
import {createClient} from '@/lib/supabase/server';

const headers = {'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'};
const empty = (status: number) => new Response(null, {status, headers});

export async function GET(request: Request, {params}: {params: Promise<{post: string}>}) {
  try {
    const {post} = await params;
    if (!mediaReadsUseR2() || !isUuid(post) || new URL(request.url).search) return empty(404);
    const signal = abortSignals.any([request.signal, abortSignals.timeout(6000)]);
    const db = await createClient(signal);
    const {data: {user}} = await db.auth.getUser();
    if (!user) return empty(401);
    const {data, error} = await db.rpc('list_deleted_posts', {p_user_id:user.id})
      .select('thumbnail_path').eq('id', post).maybeSingle();
    if (error) return empty(503);
    const path = deletedThumbnailPath(data?.thumbnail_path ?? null);
    if (!path?.startsWith(`${user.id}/${post}/`)) return empty(404);
    const read = await authorizedOwnerR2Read(db, user.id, signal);
    if (!read) return empty(401);
    const result = await read(path, {maxBytes: MAX_ORIGINAL_PHOTO_BYTES, signal});
    if (result.error) return empty(mediaReadFailureStatus(result.error));
    return new Response(result.data.body, {headers: {...headers, 'Content-Type': 'image/jpeg'}});
  } catch {
    return empty(503);
  }
}
