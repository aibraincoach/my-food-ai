import {abortSignals} from '@/lib/cancellation';
import {createClient} from '@/lib/supabase/server';
import {feedPhotoPath, readFeedSource, reserveFeedPhoto, resizeFeedPhoto, MAX_FEED_SOURCE_BYTES} from '@/lib/posts/feed-photo';
import {streamingUserMediaStore} from '@/lib/media/store/supabase-server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers = {'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'};
const fail = (status: number) => Response.json({message_code:"unknownFailure"}, {status, headers});

export async function serveFeedPhoto(request: Request, context: {params: Promise<{owner: string; post: string; media: string}>}) {
  try { return await readPhoto(request, context); }
  catch { return fail(503); }
}

async function readPhoto(request: Request, context: {params: Promise<{owner: string; post: string; media: string}>}) {
  const {owner, post, media} = await context.params;
  if (![owner, post, media].every(value => UUID.test(value)) || new URL(request.url).search) return fail(404);
  const signal = abortSignals.any([request.signal, abortSignals.timeout(4000)]);
  const db = await createClient(signal);
  // Identity from the cookie avoids a network Auth call per photo. The next
  // lookup and original object fetch still enforce real session RLS.
  const {data: {session}} = await db.auth.getSession();
  if (!session?.user) return fail(401);
  if (owner !== session.user.id) return fail(404);
  const {data, error} = await db.from('post_media').select('storage_path,kind').eq('id', media).eq('post_id', post).maybeSingle();
  if (error || !data || data.kind !== 'photo') return fail(404);
  const path = feedPhotoPath(data.storage_path, owner, post);
  if (!path) return fail(404);
  // The URL is owner-scoped and ownership is checked on every request, including
  // the 304 path. Varying on Cookie made every session-token refresh refetch.
  const cacheHeaders = {...headers, 'Cache-Control': 'private, max-age=31536000, immutable', ETag: `"${media}-v2"`};
  // Authenticate and verify ownership even for conditional reads. No Storage
  // request or image work is needed when the browser already has this media.
  if (request.headers.get('if-none-match') === cacheHeaders.ETag) {
    return new Response(null, {status: 304, headers: cacheHeaders});
  }
  const release = reserveFeedPhoto();
  if (!release) return fail(503);
  try {
    const {data: {session}} = await db.auth.getSession();
    if (!session?.access_token) return fail(401);
    const store = streamingUserMediaStore(db, session.user.id, {origin: process.env.NEXT_PUBLIC_SUPABASE_URL!, headers: {Authorization: `Bearer ${session.access_token}`, apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!}, request: fetch});
    const response = await store.get(path, {maxBytes: MAX_FEED_SOURCE_BYTES, signal});
    if (response.error) throw response.error;
    const source = await readFeedSource(response.data);
    try {
      const output = await resizeFeedPhoto(source);
      if (signal.aborted) return fail(503);
      return new Response(new Uint8Array(output), {headers: {...cacheHeaders, 'Content-Type': 'image/webp'}});
    } catch {
      return fail(503);
    }
  } catch { return fail(503); }
  finally { release(); }
}
