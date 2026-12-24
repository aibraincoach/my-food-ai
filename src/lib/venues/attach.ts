import type {SupabaseClient} from '@supabase/supabase-js';
import {readManifest} from './lookup';
import {createR2VenueStore, venueR2ConfigFromEnv} from './r2-store';
import {createLocalVenueStore} from './local-store';
import type {VenuePoint, VenueStore} from './types';
import {normaliseVenueInput, type VenueInput} from './validation';

function storeForAttach(): VenueStore | null {
  if (process.env.MFA_TEST_DISPOSABLE === '1' && process.env.VENUES_LOCAL_DIR) return createLocalVenueStore(process.env.VENUES_LOCAL_DIR);
  const config = venueR2ConfigFromEnv();
  return config ? createR2VenueStore(config) : null;
}


/** Store the picked Overture venue (service role) so post_locations can reference it. */
export async function upsertPickedVenue(admin: SupabaseClient, venue: VenueInput): Promise<boolean> {
  const store = storeForAttach();
  const manifest = store ? await readManifest(store).catch(() => null) : null;
  const release = manifest?.release ?? 'unknown';
  const clean = normaliseVenueInput(venue);
  const {error} = await admin.rpc('upsert_venue', {
    p_id: clean.id, p_name: clean.name, p_category: clean.category, p_address: clean.address,
    p_lat: clean.lat, p_lng: clean.lng, p_confidence: clean.confidence,
    p_source: clean.source, p_release: release,
  });
  return !error;
}

/** Attach a picked venue to a meal as the owner (service caller passes the verified user id). */
export async function attachVenueToMeal(admin: SupabaseClient, userId: string, postId: string, venue: VenueInput, from?: VenuePoint | null): Promise<boolean> {
  if (!await upsertPickedVenue(admin, venue)) return false;
  const {error} = await admin.rpc('move_meal_to_venue_for', {
    p_post: postId, p_user: userId, p_venue: venue.id,
    p_from_lat: from?.lat ?? null, p_from_lng: from?.lng ?? null,
  });
  return !error;
}
