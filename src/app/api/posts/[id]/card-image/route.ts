import {after} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {isUuid} from '@/lib/posts/items';
import {shareCardImage} from '@/lib/pipeline/share-card-image';
import type {Locale} from '@/i18n/locales';

async function requestedLocale(request: Request): Promise<Locale | null> {
  try {
    const body = await request.json() as {locale?: unknown} | null;
    return body?.locale === 'ja' ? 'ja' : body?.locale === 'en' ? 'en' : null;
  } catch {
    return null;
  }
}

// Owner-only share card picture. Signed-out callers and other accounts get the
// same 404 as an unknown meal, so the route never confirms a meal exists.
export async function POST(request: Request, {params}: {params: Promise<{id: string}>}) {
  const db = await createClient();
  const {data: {user}, error: authError} = await db.auth.getUser();
  if (authError) console.error('Share card auth read failed', authError.message);
  if (!user) return new Response(null, {status: 404});
  const {id} = await params;
  if (!isUuid(id)) return new Response(null, {status: 404});
  const {data: post, error} = await db.from('posts').select('id,status,author_locale').eq('id', id).eq('user_id', user.id).maybeSingle();
  if (error) { console.error('Share card post read failed', error.message); return new Response(null, {status: 503}); }
  if (!post || post.status !== 'ready') return new Response(null, {status: 404});
  const locale: Locale = await requestedLocale(request) ?? (post.author_locale === 'ja' ? 'ja' : 'en');
  try {
    const image = await shareCardImage(createAdminClient(), {userId: user.id, postId: id, locale, defer: task => after(task)});
    if (!image) return new Response(null, {status: 404});
    return new Response(new Blob([image.bytes as BlobPart], {type: 'image/png'}), {
      status: 200,
      headers: {'content-type': 'image/png', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff'},
    });
  } catch (error) {
    console.error('Share card image failed', error instanceof Error ? (error.stack ?? error.message) : 'unknown');
    return new Response(null, {status: 503});
  }
}
