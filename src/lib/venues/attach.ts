import type {SupabaseClient} from '@supabase/supabase-js';
import {readManifest, tileKey} from './lookup';
import {encodeGeohash, neighbourTiles} from './geohash';
import {createR2VenueStore, venueR2ConfigFromEnv} from './r2-store';
import {createLocalVenueStore} from './local-store';
import type {VenuePoint, VenueStore} from './types';
import {normaliseVenueInput, validVenueInput, type VenueInput} from './validation';

function storeForAttach(): VenueStore | null {
  if (process.env.MFA_TEST_DISPOSABLE === '1' && process.env.VENUES_LOCAL_DIR) return createLocalVenueStore(process.env.VENUES_LOCAL_DIR);
  const config = venueR2ConfigFromEnv();
  return config ? createR2VenueStore(config) : null;
}


/** Read the picked venue from the current Overture area files; the client only names
 * an id and a point, never the venue's text or position. */
export async function readPickedVenue(store: VenueStore, venue: Pick<VenueInput, 'id' | 'lat' | 'lng'>): Promise<{record: VenueInput; release: string} | null> {
  if (!Number.isFinite(venue.lat) || !Number.isFinite(venue.lng)) return null;
  const manifest = await readManifest(store).catch(() => null);
  if (!manifest) return null;
  const minimum = Math.max(0.7, manifest.confidence_min);
  const ownTile = encodeGeohash(venue.lat, venue.lng, manifest.tile_precision);
  const tiles = [ownTile, ...neighbourTiles(venue.lat, venue.lng, manifest.tile_precision).filter(tile => tile !== ownTile)];
  for (const tile of tiles) {
    const value = await store.getJson(tileKey(manifest.release, tile)).catch(() => null);
    if (!Array.isArray(value)) continue;
    for (const row of value) {
      if (!row || typeof row !== 'object') continue;
      const record = row as Record<string, unknown>;
      if (record.id !== venue.id) continue;
      const candidate = {id: record.id, name: record.name, category: record.category ?? null, address: record.address ?? null, lat: record.lat, lng: record.lng, confidence: record.confidence, source: record.source ?? null};
      if (!validVenueInput(candidate) || candidate.confidence < minimum) return null;
      return {record: normaliseVenueInput(candidate), release: manifest.release};
    }
  }
  return null;
}

export type VenueUpsertResult = 'ok' | 'not_found' | 'unavailable';

/** Store the picked Overture venue (service role) so post_locations can reference it. */
export async function upsertPickedVenue(admin: SupabaseClient, venue: VenueInput): Promise<VenueUpsertResult> {
  const store = storeForAttach();
  if (!store) return 'unavailable';
  let resolved;
  try { resolved = await readPickedVenue(store, venue); } catch { return 'unavailable'; }
  if (!resolved) return 'not_found';
  const clean = resolved.record;
  const {error} = await admin.rpc('upsert_venue', {
    p_id: clean.id, p_name: clean.name, p_category: clean.category, p_address: clean.address,
    p_lat: clean.lat, p_lng: clean.lng, p_confidence: clean.confidence,
    p_source: clean.source, p_release: resolved.release,
  });
  return error ? 'unavailable' : 'ok';
}

/** Attach a picked venue to a meal as the owner (service caller passes the verified user id). */
export async function attachVenueToMeal(admin: SupabaseClient, userId: string, postId: string, venue: VenueInput, from?: VenuePoint | null): Promise<boolean> {
  if (await upsertPickedVenue(admin, venue) !== 'ok') return false;
  const {error} = await admin.rpc('move_meal_to_venue_for', {
    p_post: postId, p_user: userId, p_venue: venue.id,
    p_from_lat: from?.lat ?? null, p_from_lng: from?.lng ?? null,
  });
  return !error;
}
