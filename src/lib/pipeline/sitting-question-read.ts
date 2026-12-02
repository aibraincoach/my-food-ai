import type {SupabaseClient} from '@supabase/supabase-js';
import type {NeedsInput} from './needs-input';
import {filterSittingQuestion, sittingWindow} from './sitting-question';
import {ioError} from '@/lib/worker/errors';

type SittingPost = {postId: string; userId: string; eatenAt: string; namedFoods: string[]};

export async function filterQuestionFromSitting(
  admin: SupabaseClient, current: SittingPost, question: NeedsInput | null | undefined,
): Promise<NeedsInput | null | undefined> {
  if (!question || question.short !== 'Clarification needed' || !current.namedFoods.length) return question;
  const window = sittingWindow(current.eatenAt);
  if (!window) throw new Error('Same-sitting meal time is invalid.');
  const {data: posts, error, status} = await admin.from('posts')
    .select('id,caption').eq('user_id', current.userId).neq('id', current.postId)
    .is('deleted_at', null).gte('eaten_at', window.from).lte('eaten_at', window.to)
    .returns<{id: string; caption: string | null}[]>();
  if (error) throw ioError('Same-sitting meals could not be read.', error, status);
  if (!posts?.length) return question;
  // IDs originate only from the owner-filtered query above. Never scan items
  // independently with the worker's service-role privileges.
  const {data: items, error: itemError, status: itemStatus} = await admin.from('current_post_items')
    .select('name').in('post_id', posts.map(post => post.id)).returns<{name: string}[]>();
  if (itemError) throw ioError('Same-sitting foods could not be read.', itemError, itemStatus);
  return filterSittingQuestion(question, current.namedFoods,
    [...posts.map(post => post.caption ?? ''), ...(items ?? []).map(item => item.name)]);
}
