// Geohash tiles for the venue area files (#1592 / #1225 Step B).
// Precision 5 tiles are about 4.9 km x 4.9 km; a lookup reads the 3x3 block
// around the point so every place within 150 m is in one of the nine files.
const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

export const VENUE_TILE_PRECISION = 5;

export function encodeGeohash(lat: number, lng: number, precision = VENUE_TILE_PRECISION): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw Error('Invalid coordinates');
  }
  let latMin = -90, latMax = 90, lngMin = -180, lngMax = 180;
  let even = true, bit = 0, ch = 0;
  let hash = '';
  while (hash.length < precision) {
    if (even) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) { ch = (ch << 1) | 1; lngMin = mid; } else { ch = ch << 1; lngMax = mid; }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) { ch = (ch << 1) | 1; latMin = mid; } else { ch = ch << 1; latMax = mid; }
    }
    even = !even;
    if (++bit === 5) { hash += BASE32[ch]; bit = 0; ch = 0; }
  }
  return hash;
}

export function geohashBounds(hash: string): {latMin: number; latMax: number; lngMin: number; lngMax: number} {
  let latMin = -90, latMax = 90, lngMin = -180, lngMax = 180;
  let even = true;
  for (const char of hash) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw Error('Invalid geohash');
    for (let mask = 16; mask > 0; mask >>= 1) {
      if (even) {
        const mid = (lngMin + lngMax) / 2;
        if (index & mask) lngMin = mid; else lngMax = mid;
      } else {
        const mid = (latMin + latMax) / 2;
        if (index & mask) latMin = mid; else latMax = mid;
      }
      even = !even;
    }
  }
  return {latMin, latMax, lngMin, lngMax};
}

/** The point's tile plus its eight neighbours (deduplicated, sorted). */
export function neighbourTiles(lat: number, lng: number, precision = VENUE_TILE_PRECISION): string[] {
  const tile = encodeGeohash(lat, lng, precision);
  const {latMin, latMax, lngMin, lngMax} = geohashBounds(tile);
  const latStep = latMax - latMin, lngStep = lngMax - lngMin;
  const tiles = new Set<string>([tile]);
  for (const dLat of [-latStep, 0, latStep]) {
    for (const dLng of [-lngStep, 0, lngStep]) {
      const nextLat = lat + dLat, nextLng = lng + dLng;
      if (nextLat < -90 || nextLat > 90) continue;
      const wrappedLng = ((nextLng + 540) % 360) - 180;
      tiles.add(encodeGeohash(nextLat, wrappedLng, precision));
    }
  }
  return [...tiles].sort();
}
