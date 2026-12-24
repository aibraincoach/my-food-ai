// #1592 venue data (Overture Places, filtered to food places at confidence >= 0.7).
export const VENUE_CONFIDENCE_MIN = 0.7;
export const VENUE_RADIUS_M = 150;
export const VENUE_RESULT_CAP = 50;

export type VenueRecord = {
  id: string;
  name: string;
  category: string | null;
  address: string | null;
  lat: number;
  lng: number;
  confidence: number;
  source: string | null;
};

export type VenueResult = VenueRecord & {distance_m: number};

export type VenueManifest = {
  release: string;
  imported_at: string;
  confidence_min: number;
  tile_precision: number;
  count: number;
  countries: string[];
  sources: string[];
  licence: string;
  filtered_notice: string;
  partial?: boolean;
};

export type VenueStore = {
  /** Returns parsed JSON for a venue data key, or null when the object is absent. */
  getJson(key: string): Promise<unknown | null>;
};

export type VenuePoint = {lat: number; lng: number};

export type VenueLookupResult =
  | {ok: true; venues: VenueResult[]}
  | {ok: false; reason: 'invalid_point' | 'unavailable'};

export type VenueSearchOutcome =
  | {ok: true; venues: VenueResult[]}
  | {ok: false; reason: 'invalid_point' | 'invalid_query' | 'unavailable'};
