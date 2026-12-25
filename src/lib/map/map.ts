// Shared map rules for both maps (#1261). Everything here is pure and safe for
// the browser: no map service is contacted; tiles come from our own origin.

import type { SharedNumbers } from "@/lib/social/shared-numbers";

export const MAP_AREA_METERS = 500;
export const MAP_AREA_STEP_DEG = 0.0045;
export const MAP_MIN_PEOPLE_PER_AREA = 2;
export const MAP_AREA_MAX_ZOOM = 14;
export const MAP_MIN_ZOOM = 2;
export const MAP_MAX_ZOOM = 18;
export const MAP_TILE_TIMEOUT_MS = 15_000;
export const MAP_DEFAULT_CENTER: [number, number] = [20, 0];
export const MAP_DEFAULT_ZOOM = 2;
export const MAP_ATTRIBUTION = "© OpenStreetMap contributors";
export const MAP_ATTRIBUTION_URL = "https://openstreetmap.org/copyright";
export const MAP_PROTOMAPS_NAME = "Protomaps";
export const MAP_PROTOMAPS_URL = "https://protomaps.com";
/** Our own same-origin addresses for the PMTiles basemaps, fonts and icons. */
export const MAP_BASEMAP_WORLD_URL = "/api/map/basemap/world";
export const MAP_BASEMAP_DETAIL_URL = "/api/map/basemap/detail";
export const MAP_GLYPHS_URL = "/map/fonts/{fontstack}/{range}.pbf";
export const MAP_SPRITE_URL = "/map/sprites/light";

export type MapBounds = { minLat: number; minLng: number; maxLat: number; maxLng: number };

export type MapMeal = { id: string; caption: string; eatenAt: string; kcal: number | null };
export type OwnPlace = { id: string; lat: number; lng: number; count: number; meals: MapMeal[]; name: string | null; venueId: string | null; areaId: string };
export type OwnMapData = { places: OwnPlace[]; noLocation: number };

export type AreaMeal = {
  id: string;
  handle: string;
  avatar_url: string | null;
  eaten_at: string;
  caption: string;
  photos: { url: string; width: number | null; height: number | null; not_eaten: boolean }[];
  items: unknown[];
  numbers?: SharedNumbers;
};
export type MapArea = { id: string; lat: number; lng: number; count: number; meals: AreaMeal[] };
export type AreaMapData = { areas: MapArea[]; viewerHasLocation: boolean };

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isCoordinate = (lat: unknown, lng: unknown) =>
  isFiniteNumber(lat) && isFiniteNumber(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

/** A bounding box from the viewport; rejected rather than clamped when malformed. */
export function parseBounds(value: string | null): MapBounds | null {
  if (!value) return null;
  const parts = value.split(",");
  if (parts.length !== 4 || parts.some(part => !/^-?\d+(?:\.\d+)?$/.test(part))) return null;
  const [minLat, minLng, maxLat, maxLng] = parts.map(Number);
  if (!isCoordinate(minLat, minLng) || !isCoordinate(maxLat, maxLng)) return null;
  if (!(minLat < maxLat) || !(minLng < maxLng)) return null;
  if (maxLat - minLat > 20 || maxLng - minLng > 20) return null;
  return { minLat, minLng, maxLat, maxLng };
}

/** The area API accepts at most a 20-degree span; a wide viewport asks for a
 * 20-degree window around its centre instead of failing. */
export const MAP_AREA_MAX_SPAN_DEG = 20;
export function clampAreaBounds(bounds: MapBounds): MapBounds {
  const latMid = (bounds.minLat + bounds.maxLat) / 2, lngMid = (bounds.minLng + bounds.maxLng) / 2;
  const halfLat = Math.min(MAP_AREA_MAX_SPAN_DEG / 2, (bounds.maxLat - bounds.minLat) / 2);
  const halfLng = Math.min(MAP_AREA_MAX_SPAN_DEG / 2, (bounds.maxLng - bounds.minLng) / 2);
  return {minLat: latMid - halfLat, maxLat: latMid + halfLat, minLng: lngMid - halfLng, maxLng: lngMid + halfLng};
}

export function boundsQuery(bounds: MapBounds): string {
  return [bounds.minLat, bounds.minLng, bounds.maxLat, bounds.maxLng].map(value => value.toFixed(6)).join(",");
}

export const MAP_FIT_MIN_ZOOM = 0;
export const MAP_VIEW_WIDTH = 360;
export const MAP_VIEW_HEIGHT = 440;
export const MAP_FIT_PADDING = 40;
/** Fit the map view to a set of places: one place sits centred at street zoom;
 * several are fitted inside the padded viewport, with the zoom clamped. */
export function fitPlacesView(places: readonly {lat: number; lng: number}[], width = MAP_VIEW_WIDTH, height = MAP_VIEW_HEIGHT, padding = MAP_FIT_PADDING): {center: [number, number]; zoom: number} {
  if (!places.length) return {center: MAP_DEFAULT_CENTER, zoom: MAP_DEFAULT_ZOOM};
  const world = places.map(place => latLngToWorld(place.lat, place.lng, 0));
  const xs = world.map(point => point.x), ys = world.map(point => point.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const mid = worldToLatLng((minX + maxX) / 2, (minY + maxY) / 2, 0);
  const center: [number, number] = [mid.lat, mid.lng];
  const spanX = maxX - minX, spanY = maxY - minY;
  if (spanX < 1e-9 && spanY < 1e-9) return {center, zoom: 13};
  const availW = Math.max(1, width - 2 * padding), availH = Math.max(1, height - 2 * padding);
  const zoomX = spanX < 1e-9 ? Infinity : Math.log2(availW / spanX);
  const zoomY = spanY < 1e-9 ? Infinity : Math.log2(availH / spanY);
  return {center, zoom: Math.max(MAP_FIT_MIN_ZOOM, Math.min(13, Math.floor(Math.min(zoomX, zoomY))))};
}

export function clampZoom(zoom: number, min = MAP_MIN_ZOOM, max = MAP_MAX_ZOOM): number {
  return Math.min(max, Math.max(min, zoom));
}

// MapLibre GL JS uses 512-pixel tiles: the world is 512 CSS px wide at zoom 0.
// The projection helpers below and fitPlacesView use the same zoom convention
// as map.project / map.getZoom so a fitted view keeps every pin on screen.
const TILE_PIXELS = 512;
// Web Mercator projection: world pixel coordinates at a zoom level.
export function latLngToWorld(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const scale = TILE_PIXELS * 2 ** zoom;
  const clampedLat = Math.min(85.05112878, Math.max(-85.05112878, lat));
  const sin = Math.sin((clampedLat * Math.PI) / 180);
  const x = ((lng + 180) / 360) * scale;
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale;
  return { x, y };
}

export function worldToLatLng(x: number, y: number, zoom: number): { lat: number; lng: number } {
  const scale = TILE_PIXELS * 2 ** zoom;
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lng };
}

/** Visible bounding box for a viewport of the given size (in CSS pixels). */
export function viewportBounds(center: [number, number], zoom: number, width: number, height: number): MapBounds {
  const world = latLngToWorld(center[0], center[1], zoom);
  const topLeft = worldToLatLng(world.x - width / 2, world.y - height / 2, zoom);
  const bottomRight = worldToLatLng(world.x + width / 2, world.y + height / 2, zoom);
  return {
    minLat: Math.max(-90, Math.min(topLeft.lat, bottomRight.lat)),
    maxLat: Math.min(90, Math.max(topLeft.lat, bottomRight.lat)),
    minLng: Math.max(-180, Math.min(topLeft.lng, bottomRight.lng)),
    maxLng: Math.min(180, Math.max(topLeft.lng, bottomRight.lng)),
  };
}

/** One 500 m cell: used only for tests and client display parity, never as input to the server. */
export function areaCellId(lat: number, lng: number): string {
  const band = Math.floor((lat + 90) / MAP_AREA_STEP_DEG);
  const step = MAP_AREA_STEP_DEG / Math.max(Math.cos(((-90 + (band + 0.5) * MAP_AREA_STEP_DEG) * Math.PI) / 180), 0.1);
  return `${band}:${Math.floor((lng + 180) / step)}`;
}

function noMealCoordinates(value: unknown): boolean {
  if (!value || typeof value !== "object") return true;
  if (Array.isArray(value)) return value.every(noMealCoordinates);
  for (const [key, entry] of Object.entries(value)) {
    if (["latitude", "longitude", "meal_lat", "meal_lng"].includes(key)) return false;
    if (!noMealCoordinates(entry)) return false;
  }
  return true;
}

export function parseOwnMapResponse(value: unknown): OwnMapData | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.places) || !Number.isSafeInteger(record.noLocation) || (record.noLocation as number) < 0) return null;
  if (!noMealCoordinates(record.places)) return null;
  const places: OwnPlace[] = [];
  for (const raw of record.places) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const place = raw as Record<string, unknown>;
    if (typeof place.id !== "string" || !place.id || !isCoordinate(place.lat, place.lng)) return null;
    if (!Number.isSafeInteger(place.count) || (place.count as number) < 1 || !Array.isArray(place.meals)) return null;
    if ((place.count as number) !== place.meals.length) return null;
    const meals: MapMeal[] = [];
    for (const rawMeal of place.meals) {
      if (!rawMeal || typeof rawMeal !== "object" || Array.isArray(rawMeal)) return null;
      const meal = rawMeal as Record<string, unknown>;
      const eatenAt = typeof meal.eatenAt === "string" ? meal.eatenAt : typeof meal.eaten_at === "string" ? meal.eaten_at : null;
      if (typeof meal.id !== "string" || !uuid.test(meal.id) || typeof meal.caption !== "string" || eatenAt === null) return null;
      if (meal.kcal !== null && !isFiniteNumber(meal.kcal)) return null;
      meals.push({ id: meal.id, caption: meal.caption, eatenAt, kcal: meal.kcal as number | null });
    }
    const name = place.name === undefined || place.name === null ? null : typeof place.name === 'string' && place.name.trim() ? place.name.trim() : null;
    if (place.name !== undefined && place.name !== null && name === null) return null;
    const venueId = place.venue_id === undefined || place.venue_id === null ? null : typeof place.venue_id === 'string' && place.venue_id ? place.venue_id : null;
    if (place.venue_id !== undefined && place.venue_id !== null && venueId === null) return null;
    const areaId = typeof place.area_id === 'string' && place.area_id ? place.area_id : place.id;
    if (place.area_id !== undefined && (typeof place.area_id !== 'string' || !place.area_id)) return null;
    places.push({ id: place.id, lat: place.lat as number, lng: place.lng as number, count: place.count as number, meals, name, venueId, areaId });
  }
  return { places, noLocation: record.noLocation as number };
}

/** Server-side validation of the area RPC rows before any response is built. */
export type AreaRow = { area_id: string; center_lat: number; center_lng: number; meal_count: number; meal_ids: string[] };
export function parseAreaRows(value: unknown): AreaRow[] | null {
  if (!Array.isArray(value) || value.length > 200) return null;
  const rows: AreaRow[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const row = raw as Record<string, unknown>;
    if (typeof row.area_id !== "string" || !row.area_id || !isCoordinate(row.center_lat, row.center_lng)) return null;
    if (!Number.isSafeInteger(row.meal_count) || (row.meal_count as number) < 1 || !Array.isArray(row.meal_ids)) return null;
    if (row.meal_ids.length !== row.meal_count || row.meal_ids.some(id => typeof id !== "string" || !uuid.test(id))) return null;
    if (Object.keys(row).some(key => !["area_id", "center_lat", "center_lng", "meal_count", "meal_ids"].includes(key))) return null;
    rows.push({ area_id: row.area_id, center_lat: row.center_lat as number, center_lng: row.center_lng as number, meal_count: row.meal_count as number, meal_ids: row.meal_ids as string[] });
  }
  return rows;
}

export function parseAreaMapResponse(value: unknown): AreaMapData | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.areas) || typeof record.viewerHasLocation !== "boolean") return null;
  if (!noMealCoordinates(record.areas)) return null;
  const areas: MapArea[] = [];
  for (const raw of record.areas) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const area = raw as Record<string, unknown>;
    if (typeof area.id !== "string" || !area.id || !isCoordinate(area.lat, area.lng)) return null;
    if (!Number.isSafeInteger(area.count) || (area.count as number) < 1 || !Array.isArray(area.meals)) return null;
    const meals: AreaMeal[] = [];
    for (const rawMeal of area.meals) {
      if (!rawMeal || typeof rawMeal !== "object" || Array.isArray(rawMeal)) return null;
      const meal = rawMeal as Record<string, unknown>;
      if (typeof meal.id !== "string" || !uuid.test(meal.id) || typeof meal.handle !== "string" || typeof meal.eaten_at !== "string" || typeof meal.caption !== "string") return null;
      if (meal.avatar_url !== null && typeof meal.avatar_url !== "string") return null;
      if (!Array.isArray(meal.photos) || !Array.isArray(meal.items)) return null;
      if (meal.photos.some(photo => !photo || typeof photo !== "object" || typeof (photo as { url?: unknown }).url !== "string")) return null;
      meals.push(meal as unknown as AreaMeal);
    }
    areas.push({ id: area.id, lat: area.lat as number, lng: area.lng as number, count: area.count as number, meals });
  }
  return { areas, viewerHasLocation: record.viewerHasLocation };
}

/** The two-person rule is enforced again at the response boundary. */
export function distinctPeople(meals: readonly { handle: string }[]): number {
  return new Set(meals.map(meal => meal.handle)).size;
}

export const MAP_PIN_MERGE_PX = 40;
export const MAP_PIN_TAP_PX = 44;

export type ScreenMapPin = {
  id: string;
  lat: number;
  lng: number;
  count: number;
  kind: 'named' | 'unnamed' | 'area';
  label: string;
  memberIds: string[];
};

/** Selection stays on a merged pin when any of its places was already chosen. */
export function mergedPinSelected(selectedId: string | null | undefined, pin: Pick<ScreenMapPin, 'id' | 'memberIds'>): boolean {
  if (!selectedId) return false;
  return pin.memberIds.includes(selectedId) || pin.id === selectedId;
}

/** Merged pins zoom apart until max zoom, then open a place list. Singles select immediately. */
/** Named places first, then unnamed — merged-place sheet keeps groups apart. */
export function partitionMergedPlaceIds(
  memberIds: readonly string[],
  placeNamed: (id: string) => boolean,
): {named: string[]; unnamed: string[]} {
  const named: string[] = [];
  const unnamed: string[] = [];
  for (const id of memberIds) (placeNamed(id) ? named : unnamed).push(id);
  named.sort((left, right) => left.localeCompare(right));
  unnamed.sort((left, right) => left.localeCompare(right));
  return {named, unnamed};
}

export function mergedPinTapAction(
  memberIds: readonly string[],
  zoom: number,
  maxZoom: number,
  coords: Readonly<Record<string, {lat: number; lng: number}>>,
): 'select' | 'zoom' | 'list' {
  if (memberIds.length <= 1) return 'select';
  const first = coords[memberIds[0]!];
  const coincident = Boolean(first) && memberIds.every(id => {
    const point = coords[id];
    return point && point.lat === first!.lat && point.lng === first!.lng;
  });
  if (zoom >= maxZoom - 0.001 || coincident) return 'list';
  return 'zoom';
}

function screenPin(marker: {id: string; lat: number; lng: number; count: number; kind: ScreenMapPin['kind']; label: string}, memberIds: string[]): ScreenMapPin {
  return {...marker, memberIds};
}

/** Merge on-screen place pins closer than the threshold; Discover areas never merge. */
export function mergeMarkersForScreen<T extends {id: string; lat: number; lng: number; count: number; kind: 'named' | 'unnamed' | 'area'; label: string}>(
  markers: readonly T[],
  positions: Readonly<Record<string, {x: number; y: number}>>,
  threshold = MAP_PIN_MERGE_PX,
): ScreenMapPin[] {
  const areas = markers.filter(marker => marker.kind === 'area').map(marker => screenPin(marker, [marker.id]));
  const mergeable = markers.filter(marker => marker.kind !== 'area').slice().sort((left, right) => left.id.localeCompare(right.id));
  const used = new Set<string>();
  const merged: ScreenMapPin[] = [];
  for (const seed of mergeable) {
    if (used.has(seed.id)) continue;
    const seedPos = positions[seed.id];
    if (!seedPos) {
      used.add(seed.id);
      merged.push(screenPin(seed, [seed.id]));
      continue;
    }
    const cluster = [seed];
    used.add(seed.id);
    for (const other of mergeable) {
      if (used.has(other.id)) continue;
      const otherPos = positions[other.id];
      if (!otherPos) continue;
      if (Math.hypot(seedPos.x - otherPos.x, seedPos.y - otherPos.y) < threshold) {
        cluster.push(other);
        used.add(other.id);
      }
    }
    if (cluster.length === 1) {
      merged.push(screenPin(seed, [seed.id]));
      continue;
    }
    const members = cluster.map(marker => marker.id).sort((left, right) => left.localeCompare(right));
    const count = cluster.reduce((sum, marker) => sum + marker.count, 0);
    const unnamed = cluster.some(marker => marker.kind === 'unnamed');
    const named = cluster.some(marker => marker.kind === 'named');
    const kind: ScreenMapPin['kind'] = named ? 'named' : unnamed ? 'unnamed' : seed.kind;
    merged.push({
      id: members.join('+'),
      lat: seed.lat,
      lng: seed.lng,
      count,
      kind,
      label: cluster.slice().sort((left, right) => left.id.localeCompare(right.id)).map(marker => marker.label).join(' · '),
      memberIds: members,
    });
  }
  return [...merged, ...areas].sort((left, right) => left.memberIds[0].localeCompare(right.memberIds[0]));
}
