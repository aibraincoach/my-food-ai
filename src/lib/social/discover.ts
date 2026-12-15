import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {encodeFeedCursor, parseFeedCursor, validTimestamp, type FeedCursor} from '@/lib/posts/feed-cursor';
import {readPublicMeals} from './public-read';
import type {SharedCard} from './read';

export const discoverPageSize = 12;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const photoUrl = /^\/p\/[a-f0-9-]+_[a-f0-9]{32}_v2_320\.webp$/;
type FollowState = 'accepted' | 'pending' | null;
export type DiscoverPerson = {
  handle: string;
  avatar_url: string | null;
  meal_count: number;
  photos: string[];
  follow_state: FollowState;
  example: boolean;
};
export type DiscoverMeal = SharedCard;
export type DiscoverPage<T> = {items: T[]; next: string | null};
type MealRow = FeedCursor & {follow_state: FollowState; has_more: boolean};
type PersonRow = DiscoverPerson & {last_post_id: string; last_eaten_at: string; has_more: boolean};

const followState = (value: unknown): value is FollowState =>
  value === null || value === 'accepted' || value === 'pending';
const identifiers = (id: string, date: unknown) => typeof id === 'string' && uuid.test(id) && validTimestamp(date);

async function rows(db: SupabaseClient, rpc: 'discover_meal_ids' | 'discover_people', before: string | null) {
  const cursor = before === null ? null : parseFeedCursor(before);
  const {data, error} = await db.rpc(rpc, {
    p_before_eaten: cursor?.eaten_at ?? null,
    p_before_id: cursor?.id ?? null,
    p_limit: discoverPageSize,
  });
  if (error || !Array.isArray(data) || data.length > discoverPageSize) throw Error('Discover page unavailable');
  return data;
}

export async function readDiscoverMeals(db: SupabaseClient, before: string | null, unfollowedOnly = false): Promise<DiscoverPage<DiscoverMeal>> {
  const page = await rows(db, 'discover_meal_ids', before) as MealRow[];
  if (page.some(row => !row || !identifiers(row.id, row.eaten_at) || !followState(row.follow_state) || typeof row.has_more !== 'boolean')) {
    throw Error('Invalid Discover meal page');
  }
  const candidates = unfollowedOnly ? page.filter(row => row.follow_state !== 'accepted') : page;
  const cards = await readPublicMeals(db, candidates.map(row => row.id));
  const byId = new Map(cards.map(card => [card.id, card]));
  const last = page.at(-1);
  return {
    items: candidates.flatMap(row => {
      const card = byId.get(row.id);
      if (unfollowedOnly && (card?.visibility !== 'everyone' || card.example)) return [];
      return card?.photos.length ? [{...card, follow_state: row.follow_state??'none'}] : [];
    }),
    next: last?.has_more ? encodeFeedCursor(last) : null,
  };
}

export async function readDiscoverPeople(db: SupabaseClient, before: string | null): Promise<DiscoverPage<DiscoverPerson>> {
  const page = await rows(db, 'discover_people', before) as PersonRow[];
  if (page.some(row => !row || !identifiers(row.last_post_id, row.last_eaten_at) ||
      typeof row.handle !== 'string' || (row.avatar_url !== null && typeof row.avatar_url !== 'string') ||
      !Number.isSafeInteger(row.meal_count) || row.meal_count < 1 || !Array.isArray(row.photos) ||
      row.photos.length > 3 || row.photos.some(url => typeof url !== 'string' || !photoUrl.test(url)) ||
      !followState(row.follow_state) || typeof row.example !== 'boolean' || typeof row.has_more !== 'boolean')) {
    throw Error('Invalid Discover people page');
  }
  const last = page.at(-1);
  return {
    items: page.map(({handle, avatar_url, meal_count, photos, follow_state, example}) =>
      ({handle, avatar_url, meal_count, photos, follow_state, example})),
    next: last?.has_more ? encodeFeedCursor({id: last.last_post_id, eaten_at: last.last_eaten_at}) : null,
  };
}
