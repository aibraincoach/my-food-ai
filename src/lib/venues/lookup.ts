// #1592 / #1225 Step B: nearby venue lookup and name search over the Overture area files.
import {neighbourTiles, VENUE_TILE_PRECISION} from './geohash';
import {
  VENUE_CONFIDENCE_MIN, VENUE_RADIUS_M, VENUE_RESULT_CAP,
  type VenueLookupResult, type VenueManifest, type VenuePoint, type VenueRecord,
  type VenueResult, type VenueSearchOutcome, type VenueStore,
} from './types';

const EARTH_RADIUS_M = 6371000;

export function venueDistanceM(a: VenuePoint, b: VenuePoint): number {
  const toRad = (value: number) => value * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function validVenuePoint(point: VenuePoint | null | undefined): point is VenuePoint {
  return Boolean(point && Number.isFinite(point.lat) && Number.isFinite(point.lng)
    && point.lat >= -90 && point.lat <= 90 && point.lng >= -180 && point.lng <= 180);
}

export function manifestKey(): string { return 'venues/manifest.json'; }
export function tileKey(release: string, tile: string): string { return `venues/${release}/tiles/${tile}.json.gz`; }

export async function readManifest(store: VenueStore): Promise<VenueManifest | null> {
  const value = await store.getJson(manifestKey());
  if (!value || typeof value !== 'object') return null;
  const manifest = value as Partial<VenueManifest>;
  if (typeof manifest.release !== 'string' || !manifest.release || typeof manifest.count !== 'number') return null;
  return {
    release: manifest.release,
    imported_at: String(manifest.imported_at ?? ''),
    confidence_min: typeof manifest.confidence_min === 'number' ? manifest.confidence_min : VENUE_CONFIDENCE_MIN,
    tile_precision: typeof manifest.tile_precision === 'number' ? manifest.tile_precision : VENUE_TILE_PRECISION,
    count: manifest.count,
    countries: Array.isArray(manifest.countries) ? manifest.countries.map(String) : [],
    sources: Array.isArray(manifest.sources) ? manifest.sources.map(String) : [],
    licence: String(manifest.licence ?? ''),
    filtered_notice: String(manifest.filtered_notice ?? ''),
    partial: manifest.partial === true,
  };
}

function validRecord(value: unknown): value is VenueRecord {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<VenueRecord>;
  return typeof row.id === 'string' && row.id.length > 0
    && typeof row.name === 'string' && row.name.length > 0
    && typeof row.lat === 'number' && Number.isFinite(row.lat) && row.lat >= -90 && row.lat <= 90
    && typeof row.lng === 'number' && Number.isFinite(row.lng) && row.lng >= -180 && row.lng <= 180
    && typeof row.confidence === 'number' && Number.isFinite(row.confidence);
}

async function loadArea(store: VenueStore, manifest: VenueManifest, point: VenuePoint): Promise<VenueRecord[]> {
  const tiles = neighbourTiles(point.lat, point.lng, manifest.tile_precision);
  const loaded = await Promise.all(tiles.map(async tile => {
    const value = await store.getJson(tileKey(manifest.release, tile));
    if (value === null) return [] as VenueRecord[];
    if (!Array.isArray(value)) throw Error('Venue tile is not a list');
    return value.filter(validRecord);
  }));
  const byId = new Map<string, VenueRecord>();
  for (const row of loaded.flat()) byId.set(row.id, row);
  return [...byId.values()];
}

function withDistance(point: VenuePoint, rows: VenueRecord[], minimum: number): VenueResult[] {
  return rows
    .filter(row => row.confidence >= minimum)
    .map(row => ({...row, distance_m: Math.round(venueDistanceM(point, row) * 10) / 10}))
    .sort((a, b) => a.distance_m - b.distance_m || a.id.localeCompare(b.id));
}

/** Every venue within 150 m at confidence >= 0.7, nearest 50 at most; empty when none. */
export async function nearbyVenues(store: VenueStore, point: VenuePoint, options: {limit?: number} = {}): Promise<VenueLookupResult> {
  if (!validVenuePoint(point)) return {ok: false, reason: 'invalid_point'};
  try {
    const manifest = await readManifest(store);
    if (!manifest) return {ok: false, reason: 'unavailable'};
    const rows = await loadArea(store, manifest, point);
    const minimum = Math.max(VENUE_CONFIDENCE_MIN, manifest.confidence_min);
    const venues = withDistance(point, rows, minimum)
      .filter(row => row.distance_m <= VENUE_RADIUS_M)
      .slice(0, options.limit ?? VENUE_RESULT_CAP);
    return {ok: true, venues};
  } catch {
    return {ok: false, reason: 'unavailable'};
  }
}

function normaliseName(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['\u2019`]/g, '').replace(/\s+/g, ' ').trim();
}

/** Venues in the loaded area files whose name contains the query, nearest first. */
export async function searchVenues(store: VenueStore, point: VenuePoint, query: string, options: {limit?: number} = {}): Promise<VenueSearchOutcome> {
  if (!validVenuePoint(point)) return {ok: false, reason: 'invalid_point'};
  const needle = normaliseName(String(query ?? ''));
  if (!needle || needle.length > 100) return {ok: false, reason: 'invalid_query'};
  try {
    const manifest = await readManifest(store);
    if (!manifest) return {ok: false, reason: 'unavailable'};
    const rows = await loadArea(store, manifest, point);
    const minimum = Math.max(VENUE_CONFIDENCE_MIN, manifest.confidence_min);
    const matching = rows.filter(row => row.confidence >= minimum && normaliseName(row.name).includes(needle));
    const venues = withDistance(point, matching, minimum).slice(0, options.limit ?? VENUE_RESULT_CAP);
    return {ok: true, venues};
  } catch {
    return {ok: false, reason: 'unavailable'};
  }
}
