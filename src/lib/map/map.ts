// Shared map rules for both maps (#1261). Everything here is pure and safe for
// the browser: no map service is contacted; tiles come from our own origin.

export const MAP_AREA_METERS = 500;
export const MAP_AREA_STEP_DEG = 0.0045;
export const MAP_MIN_PEOPLE_PER_AREA = 2;
export const MAP_AREA_MAX_ZOOM = 14;
export const MAP_MIN_ZOOM = 2;
export const MAP_MAX_ZOOM = 18;
export const MAP_TILE_SIZE = 256;
export const MAP_TILE_TIMEOUT_MS = 15_000;
export const MAP_DEFAULT_CENTER: [number, number] = [20, 0];
export const MAP_DEFAULT_ZOOM = 2;
export const MAP_ATTRIBUTION = "© OpenStreetMap contributors";

export type MapBounds = { minLat: number; minLng: number; maxLat: number; maxLng: number };

export type MapMeal = { id: string; caption: string; eatenAt: string; kcal: number | null };
export type OwnPlace = { id: string; lat: number; lng: number; count: number; meals: MapMeal[] };
export type OwnMapData = { places: OwnPlace[]; noLocation: number };

export type AreaMeal = {
  id: string;
  handle: string;
  avatar_url: string | null;
  eaten_at: string;
  caption: string;
  photos: { url: string; width: number | null; height: number | null; not_eaten: boolean }[];
  items: unknown[];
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

export function boundsQuery(bounds: MapBounds): string {
  return [bounds.minLat, bounds.minLng, bounds.maxLat, bounds.maxLng].map(value => value.toFixed(6)).join(",");
}

/** Our own tile address. It is always same-origin; no third-party map host exists. */
export function tileUrl(z: number, x: number, y: number): string {
  return `/api/map/tiles/${z}/${x}/${y}`;
}

export function clampZoom(zoom: number, min = MAP_MIN_ZOOM, max = MAP_MAX_ZOOM): number {
  return Math.min(max, Math.max(min, zoom));
}

// Web Mercator projection: world pixel coordinates at a zoom level.
export function latLngToWorld(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const scale = MAP_TILE_SIZE * 2 ** zoom;
  const clampedLat = Math.min(85.05112878, Math.max(-85.05112878, lat));
  const sin = Math.sin((clampedLat * Math.PI) / 180);
  const x = ((lng + 180) / 360) * scale;
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale;
  return { x, y };
}

export function worldToLatLng(x: number, y: number, zoom: number): { lat: number; lng: number } {
  const scale = MAP_TILE_SIZE * 2 ** zoom;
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

export type TileRef = { z: number; x: number; y: number };
/** The own-origin tiles needed to cover a viewport at one zoom level. */
export function visibleTiles(center: [number, number], zoom: number, width: number, height: number): TileRef[] {
  const world = latLngToWorld(center[0], center[1], zoom);
  const count = 2 ** zoom;
  const minX = Math.floor((world.x - width / 2) / MAP_TILE_SIZE);
  const maxX = Math.floor((world.x + width / 2) / MAP_TILE_SIZE);
  const minY = Math.max(0, Math.floor((world.y - height / 2) / MAP_TILE_SIZE));
  const maxY = Math.min(count - 1, Math.floor((world.y + height / 2) / MAP_TILE_SIZE));
  const tiles: TileRef[] = [];
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) tiles.push({z: zoom, x: ((x % count) + count) % count, y});
  return tiles;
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
      if (typeof meal.id !== "string" || !uuid.test(meal.id) || typeof meal.caption !== "string" || typeof meal.eaten_at !== "string") return null;
      if (meal.kcal !== null && !isFiniteNumber(meal.kcal)) return null;
      meals.push({ id: meal.id, caption: meal.caption, eatenAt: meal.eaten_at, kcal: meal.kcal as number | null });
    }
    places.push({ id: place.id, lat: place.lat as number, lng: place.lng as number, count: place.count as number, meals });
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
