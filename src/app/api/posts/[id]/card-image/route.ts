import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {isUuid} from '@/lib/posts/items';
import {shareCardImage} from '@/lib/pipeline/share-card-image';
import type {Locale} from '@/i18n/locales';

// Owner-only share card picture. Signed-out callers and other accounts get the
// same 404 as an unknown meal, so the route never confirms a meal exists.
export async function POST(_request: Request, {params}: {params: Promise<{id: string}>}) {
  const db = await createClient();
  const {data: {user}} = await db.auth.getUser();
  if (!user) return new Response(null, {status: 404});
  const {id} = await params;
  if (!isUuid(id)) return new Response(null, {status: 404});
  const {data: post, error} = await db.from('posts').select('id,author_locale').eq('id', id).eq('user_id', user.id).maybeSingle();
  if (error) return new Response(null, {status: 503});
  if (!post) return new Response(null, {status: 404});
  const locale: Locale = post.author_locale === 'ja' ? 'ja' : 'en';
  try {
    const image = await shareCardImage(createAdminClient(), {userId: user.id, postId: id, locale});
    if (!image) return new Response(null, {status: 404});
    return new Response(new Blob([image.bytes as BlobPart], {type: 'image/png'}), {
      status: 200,
      headers: {'content-type': 'image/png', 'cache-control': 'private, no-store'},
    });
  } catch {
    return new Response(null, {status: 503});
  }
}
