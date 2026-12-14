import {abortSignals} from '@/lib/cancellation';
import {authorizedOwnerR2Read} from '@/lib/media/store/read-server';
import {mediaReadsUseR2} from '@/lib/media/store/read-mode';
import {mediaReadFailureStatus} from '@/lib/media/store/types';
import {MAX_ORIGINAL_PHOTO_BYTES} from '@/lib/media/photo-limits';
import {isUuid} from '@/lib/posts/items';
import {createClient} from '@/lib/supabase/server';

const headers = {'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'};
const empty = (status: number) => new Response(null, {status, headers});

export async function GET(request: Request, {params}: {params: Promise<{post: string; item: string}>}) {
  try {
    const {post, item} = await params;
    if (!mediaReadsUseR2() || !isUuid(post) || !isUuid(item) || new URL(request.url).search) return empty(404);

    const signal = abortSignals.any([request.signal, abortSignals.timeout(6000)]);
    const db = await createClient(signal);
    const {data: {user}} = await db.auth.getUser();
    if (!user) return empty(401);
    const owned = await db.from('posts').select('id').eq('id', post).eq('user_id', user.id).is('deleted_at', null).maybeSingle();
    if (owned.error) return empty(503);
    if (!owned.data) return empty(404);

    const mask = await db.from('current_post_items').select('mask_path').eq('id', item).eq('post_id', post).maybeSingle();
    if (mask.error) return empty(503);
    const path = mask.data?.mask_path;
    if (!path?.startsWith(`${user.id}/${post}/masks/`) || !path.endsWith('.png')) return empty(404);

    const read = await authorizedOwnerR2Read(db, user.id, signal);
    if (!read) return empty(401);
    const result = await read(path, {maxBytes: MAX_ORIGINAL_PHOTO_BYTES, signal});
    if (result.error) return empty(mediaReadFailureStatus(result.error));
    return new Response(result.data.body, {headers: {...headers, 'Content-Type': 'image/png'}});
  } catch {
    return empty(503);
  }
}
