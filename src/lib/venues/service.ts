import 'server-only';
import {nearbyVenues, searchVenues} from './lookup';
import {createR2VenueStore, venueR2ConfigFromEnv} from './r2-store';
import type {VenueLookupResult, VenuePoint, VenueSearchOutcome, VenueStore} from './types';

export function venueStore(): VenueStore | null {
  const config = venueR2ConfigFromEnv();
  return config ? createR2VenueStore(config) : null;
}

export async function lookupNearbyVenues(point: VenuePoint): Promise<VenueLookupResult> {
  const store = venueStore();
  if (!store) return {ok: false, reason: 'unavailable'};
  return nearbyVenues(store, point);
}

export async function lookupVenuesByName(point: VenuePoint, query: string): Promise<VenueSearchOutcome> {
  const store = venueStore();
  if (!store) return {ok: false, reason: 'unavailable'};
  return searchVenues(store, point, query);
}
