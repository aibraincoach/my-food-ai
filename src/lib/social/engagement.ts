import type {SupabaseClient} from '@supabase/supabase-js';
import {optionalRead} from '@/lib/posts/optional-read';
import {encodeFeedCursor, parseFeedCursor} from '@/lib/posts/feed-cursor';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

export type MealEngagement = {
  like_count: number;
  comment_count: number;
  liked_by_me: boolean;
  follow_state: 'none' | 'pending' | 'accepted' | 'self';
};

const followStates = new Set<string>(['none', 'pending', 'accepted', 'self']);
const replyCursorPrefix = 'r1_';

export function encodeReplyCursor(reply: {id: string; created_at: string}): string {
  return replyCursorPrefix + encodeFeedCursor({id: reply.id, eaten_at: reply.created_at});
}

export function parseReplyCursor(value: string): {id: string; created_at: string} {
  if (!value.startsWith(replyCursorPrefix)) throw new Error('Invalid reply cursor.');
  const {id, eaten_at} = parseFeedCursor(value.slice(replyCursorPrefix.length));
  return {id, created_at: eaten_at};
}

export function parseReplyBody(input: unknown): {body: string; mediaId: string | null} | null {
  if (!input || typeof input !== 'object' || !('body' in input) || typeof input.body !== 'string') return null;
  const body = input.body.trim();
  if (!body || body.includes('\0') || Array.from(body).length > 1000) return null;
  if ('mediaId' in input && input.mediaId != null) {
    if (typeof input.mediaId !== 'string' || !isUuid(input.mediaId)) return null;
    return {body, mediaId: input.mediaId};
  }
  return {body, mediaId: null};
}

export async function readMealEngagement(db: SupabaseClient, ids: readonly string[]): Promise<Map<string, MealEngagement>> {
  const posts = [...new Set(ids)];
  if (!posts.length) return new Map();

  const {data, error} = await db.rpc('read_meal_engagement', {p_post_ids: posts});
  if (error) throw new Error('Meal engagement could not be read.');
  if (!Array.isArray(data) || data.length > posts.length) throw new Error('Invalid meal engagement response.');

  const result = new Map<string, MealEngagement>();
  for (const row of data) {
    if (!row || typeof row !== 'object') throw new Error('Invalid meal engagement response.');
    const {post_id, like_count, comment_count, liked_by_me, follow_state} = row;
    if (!posts.includes(post_id) || result.has(post_id) ||
        !Number.isSafeInteger(like_count) || like_count < 0 ||
        !Number.isSafeInteger(comment_count) || comment_count < 0 ||
        typeof liked_by_me !== 'boolean' || !followStates.has(follow_state)) {
      throw new Error('Invalid meal engagement response.');
    }
    result.set(post_id, {like_count, comment_count, liked_by_me, follow_state});
  }
  return result;
}

export function optionalMealEngagement(db: SupabaseClient, ids: readonly string[]) {
  return optionalRead('meal-engagement', () => readMealEngagement(db, ids), new Map<string, MealEngagement>());
}

export async function withMealEngagement<T extends {id: string}>(db: SupabaseClient, cards: T[]) {
  if (!cards.length) return cards;
  const engagement = await optionalMealEngagement(db, cards.map(card => card.id));
  return cards.map(card => ({...card, ...engagement.get(card.id)}));
}
