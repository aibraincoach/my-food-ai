import type {SupabaseClient} from '@supabase/supabase-js';
import type {NeedsInput} from './needs-input';
import {filterSittingQuestion, sittingWindow} from './sitting-question';
import {ioError} from '@/lib/worker/errors';

const POST_LIMIT = 200;
const POST_BATCH = 100;
const ITEM_PAGE = 1000;
const ITEM_LIMIT = 5000;

type SittingPost = {postId: string; userId: string; eatenAt: string; namedFoods: string[]};

export async function filterQuestionFromSitting(
  admin: SupabaseClient, current: SittingPost, question: NeedsInput | null | undefined,
): Promise<NeedsInput | null | undefined> {
  if (!question || question.short !== 'Clarification needed' || !current.namedFoods.length) return question;
  const window = sittingWindow(current.eatenAt);
  if (!window) throw new Error('Same-sitting meal time is invalid.');
  const {data: posts, error, status} = await admin.from('posts')
    .select('id').eq('user_id', current.userId).neq('id', current.postId)
    .is('deleted_at', null).gte('eaten_at', window.from).lte('eaten_at', window.to)
    .order('eaten_at').order('id').limit(POST_LIMIT + 1).returns<{id: string}[]>();
  if (error) throw ioError('Same-sitting meals could not be read.', error, status);
  if (!posts?.length || posts.length > POST_LIMIT) return question;
  // IDs come from the owner-filtered query. Incomplete evidence keeps the question.
  const foods: string[] = [];
  for (let start = 0; start < posts.length; start += POST_BATCH) {
    const ids = posts.slice(start, start + POST_BATCH).map(post => post.id);
    for (let offset = 0; ; offset += ITEM_PAGE) {
      const size = Math.min(ITEM_PAGE, ITEM_LIMIT + 1 - foods.length);
      const {data: items, error: itemError, status: itemStatus} = await admin.from('current_post_items')
        .select('name').in('post_id', ids).order('post_id').order('id')
        .range(offset, offset + size - 1).returns<{name: string}[]>();
      if (itemError) throw ioError('Same-sitting foods could not be read.', itemError, itemStatus);
      for (const item of items ?? []) foods.push(item.name);
      if (foods.length > ITEM_LIMIT) return question;
      if ((items?.length ?? 0) < size) break;
    }
  }
  return filterSittingQuestion(question, current.namedFoods, foods);
}
