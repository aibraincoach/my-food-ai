import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {serviceWriteMediaStore} from '@/lib/media/store/write-server';
import {withR2Reads} from '@/lib/media/store/read-server';
import {isOwnedShareCardImagePath,shareCardImageDirectory,shareCardImagePath} from '@/lib/media/paths';
import type {MediaStore} from '@/lib/media/store/types';
import {ioError} from '@/lib/worker/errors';
import {requireStoredNutrition,type CurrentItem} from '@/lib/nutrition/totals';
import {APP_NAME} from '@/lib/brand';
import type {Locale} from '@/i18n/locales';
import {readStoredCardData} from './render-zone';
import {renderCardPng} from './results-card';

const MAX_SHARE_CARD_BYTES = 8 * 1024 * 1024;

type Snapshot = {
  user_id: string;
  eaten_at: string;
  fingerprint: string;
  items: { item: CurrentItem; nutrition: (CurrentItem & { post_item_id: string }) | null }[];
};

export type ShareCardImage = { bytes: Uint8Array; path: string; rendered: boolean };

async function removeStaleShareCards(store: MediaStore, userId: string, postId: string, locale: Locale, currentPath: string): Promise<void> {
  const directory = `${shareCardImageDirectory(userId, postId)}/${locale}`;
  const stale: string[] = [];
  const seen = new Set<string>();
  const walk = async (dir: string): Promise<void> => {
    if (seen.has(dir)) return;
    seen.add(dir);
    let cursor: string | undefined;
    do {
      const page = await store.list(dir, { limit: 100, ...(cursor ? { cursor } : {}) });
      if (page.error) throw ioError('Share card directory could not be listed.', page.error);
      for (const entry of page.data.entries) {
        const path = `${dir}/${entry.name}`;
        if (entry.directory) await walk(path);
        else if (path !== currentPath && isOwnedShareCardImagePath(path, userId, postId)) stale.push(path);
      }
      cursor = page.data.nextCursor ?? undefined;
    } while (cursor);
  };
  await walk(directory);
  for (let index = 0; index < stale.length; index += 100) {
    const removed = await store.remove(stale.slice(index, index + 100));
    if (removed.error) throw ioError('Stale share cards could not be removed.', removed.error);
  }
}

/** Owner-scoped share card: one immutable object per meal, language and meal
 * fingerprint; a repeat request returns the stored picture without rendering. */
export async function shareCardImage(admin: SupabaseClient, {userId, postId, locale, defer = (task: () => Promise<void>) => { void task(); }}: {userId: string; postId: string; locale: Locale; defer?: (task: () => Promise<void>) => void}): Promise<ShareCardImage | null> {
  const {data, error, status} = await admin.rpc('results_card_snapshot', {p_post_id: postId});
  if (error) throw ioError(`Share card snapshot failed: ${error.message}`, error, status);
  const snapshot = data as Snapshot | null;
  if (!snapshot || snapshot.user_id !== userId) return null;
  if (snapshot.items.some(({nutrition}) => !nutrition)) return null;
  if (!/^[a-f0-9]{32}$/.test(snapshot.fingerprint)) throw new Error('Invalid card fingerprint.');
  const path = shareCardImagePath(userId, postId, locale, snapshot.fingerprint);
  const store = await withR2Reads(await serviceWriteMediaStore(admin));
  const existing = await store.download(path, {maxBytes: MAX_SHARE_CARD_BYTES});
  let bytes: Uint8Array;
  let rendered = false;
  if (!existing.error) {
    bytes = new Uint8Array(await existing.data.arrayBuffer());
  } else if (existing.error.kind === 'missing') {
    const nutrition = snapshot.items.map(({item, nutrition}) => ({...requireStoredNutrition(nutrition!), name: item.name}));
    const source = {id: postId, eaten_at: snapshot.eaten_at,
      items: snapshot.items.map(({item}, index) => ({...item, ...nutrition[index]}))};
    const cardData = await readStoredCardData(admin, userId, source, undefined, locale, true);
    // Share-card pictures cap long meals at the five biggest items by calories.
    const png = new Uint8Array(await renderCardPng({data: cardData, locale, brand: APP_NAME, itemLimit: 5}));
    const upload = await store.put(path, png, {contentType: 'image/png', cacheControl: '3600', upsert: false});
    if (upload.error) {
      if (upload.error.kind === 'exists') {
        const raced = await store.download(path, {maxBytes: MAX_SHARE_CARD_BYTES});
        if (raced.error) throw ioError(`Share card read failed: ${raced.error.message}`, raced.error);
        bytes = new Uint8Array(await raced.data.arrayBuffer());
      } else {
        throw ioError(`Share card upload failed: ${upload.error.message}`, upload.error);
      }
    } else {
      bytes = png;
      rendered = true;
    }
  } else {
    throw ioError(`Share card read failed: ${existing.error.message}`, existing.error);
  }
  // A cache hit already points at the current fingerprint's object; cleanup only
  // follows a fresh render and never blocks returning the picture.
  if (rendered) {
    // Stale cleanup runs after the response so the first tap returns the PNG
    // immediately; the route hands it to Next's after().
    defer(async () => {
      try {
        // A concurrent edit may have rendered a newer fingerprint already; only
        // delete older objects when this snapshot is still the current meal.
        const {data: latest, error: latestError} = await admin.rpc('results_card_snapshot', {p_post_id: postId});
        if (latestError) throw latestError;
        if ((latest as Snapshot | null)?.fingerprint === snapshot.fingerprint) {
          await removeStaleShareCards(store, userId, postId, locale, path);
        }
      } catch (error) {
        console.warn('Share card stale cleanup deferred', {path, error: error instanceof Error ? error.message : 'unknown'});
      }
    });
  }
  return {bytes, path, rendered};
}
