// #1592: venue records come from the Overture lookup only; never from typed text
// or a person's own coordinates.
export type VenueInput = {
  id: string;
  name: string;
  category: string | null;
  address: string | null;
  lat: number;
  lng: number;
  confidence: number;
  source: string | null;
};

export function validVenueInput(value: unknown): value is VenueInput {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return typeof row.id === 'string' && row.id.length >= 1 && row.id.length <= 64
    && typeof row.name === 'string' && row.name.trim().length >= 1 && row.name.length <= 200
    && (row.category === null || row.category === undefined || (typeof row.category === 'string' && row.category.length <= 200))
    && (row.address === null || row.address === undefined || (typeof row.address === 'string' && row.address.length <= 500))
    && typeof row.lat === 'number' && Number.isFinite(row.lat) && row.lat >= -90 && row.lat <= 90
    && typeof row.lng === 'number' && Number.isFinite(row.lng) && row.lng >= -180 && row.lng <= 180
    && typeof row.confidence === 'number' && Number.isFinite(row.confidence) && row.confidence >= 0.7 && row.confidence <= 1
    && (row.source === null || row.source === undefined || (typeof row.source === 'string' && row.source.length <= 100));
}

export function normaliseVenueInput(value: VenueInput): VenueInput {
  return {
    id: value.id,
    name: value.name.trim(),
    category: value.category?.trim() || null,
    address: value.address?.trim() || null,
    lat: value.lat,
    lng: value.lng,
    confidence: value.confidence,
    source: value.source?.trim() || null,
  };
}

export type MealVenueView = {
  place_id: string | null;
  name: string | null;
  category: string | null;
  address: string | null;
  distance_m: number | null;
  lat: number | null;
  lng: number | null;
  has_location: boolean;
};

export function mealVenueFromRow(row: Record<string, unknown> | null | undefined): MealVenueView {
  return {
    place_id: typeof row?.place_id === 'string' ? row.place_id : null,
    name: typeof row?.name === 'string' ? row.name : null,
    category: typeof row?.category === 'string' ? row.category : null,
    address: typeof row?.address === 'string' ? row.address : null,
    distance_m: typeof row?.distance_m === 'number' && Number.isFinite(row.distance_m) ? row.distance_m : null,
    lat: typeof row?.lat === 'number' && Number.isFinite(row.lat) ? row.lat : null,
    lng: typeof row?.lng === 'number' && Number.isFinite(row.lng) ? row.lng : null,
    has_location: Boolean(row?.has_location),
  };
}
