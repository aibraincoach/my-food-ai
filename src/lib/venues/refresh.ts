// #1592 / #1225 Step B: refresh venues to a newer Overture release.
// Ids are kept; venues absent from the new release are marked closed, never deleted.
import type {SupabaseClient} from '@supabase/supabase-js';
import {encodeGeohash, neighbourTiles} from './geohash';
import {readManifest, tileKey, validVenuePoint} from './lookup';
import {VENUE_CONFIDENCE_MIN, type VenueRecord, type VenueStore} from './types';
import {validVenueInput} from './validation';

export type VenueRefreshResult =
  | {ok: true; release: string; checked: number; updated: number; closed: number}
  | {ok: false; reason: 'no_manifest' | 'partial_manifest' | 'unavailable'};

type StoredVenue = {id: string; lat: number; lng: number};

export async function refreshVenues(db: SupabaseClient, store: VenueStore, options: {batch?: number} = {}): Promise<VenueRefreshResult> {
  let manifest;
  try { manifest = await readManifest(store); } catch { return {ok: false, reason: 'unavailable'}; }
  if (!manifest) return {ok: false, reason: 'no_manifest'};
  if (manifest.partial) return {ok: false, reason: 'partial_manifest'};
  const batch = options.batch ?? 500;
  const minimum = Math.max(VENUE_CONFIDENCE_MIN, manifest.confidence_min);
  const rows: StoredVenue[] = [];
  try {
    for (let offset = 0; ; offset += batch) {
      const {data, error} = await db.from('venues').select('id,lat,lng').order('id', {ascending: true}).range(offset, offset + batch - 1);
      if (error) return {ok: false, reason: 'unavailable'};
      for (const row of data ?? []) {
        if (typeof row.id === 'string' && validVenuePoint({lat: Number(row.lat), lng: Number(row.lng)})) {
          rows.push({id: row.id, lat: Number(row.lat), lng: Number(row.lng)});
        }
      }
      if ((data?.length ?? 0) < batch) break;
    }
    // Check each stored venue in its own tile and its eight neighbours: a newer
    // release may have moved it slightly across a tile boundary.
    const loadedTiles = new Map<string, Map<string, VenueRecord>>();
    const tileRecords = async (tile: string) => {
      if (!loadedTiles.has(tile)) {
        const value = await store.getJson(tileKey(manifest.release, tile));
        const byId = new Map<string, VenueRecord>();
        if (Array.isArray(value)) {
          for (const row of value as VenueRecord[]) {
            if (row && validVenueInput(row) && row.confidence >= minimum) byId.set(row.id, row);
          }
        }
        loadedTiles.set(tile, byId);
        while (loadedTiles.size > 500) { const first = loadedTiles.keys().next().value; if (first === undefined) break; loadedTiles.delete(first); }
      }
      return loadedTiles.get(tile)!;
    };
    rows.sort((a, b) => encodeGeohash(a.lat, a.lng, manifest.tile_precision).localeCompare(encodeGeohash(b.lat, b.lng, manifest.tile_precision)) || a.id.localeCompare(b.id));
    const updated: VenueRecord[] = [];
    const closed: string[] = [];
    for (const member of rows) {
      let next: VenueRecord | undefined;
      for (const tile of neighbourTiles(member.lat, member.lng, manifest.tile_precision)) {
        next = (await tileRecords(tile)).get(member.id);
        if (next) break;
      }
      if (next) updated.push({...next, name: next.name, category: next.category ?? null, address: next.address ?? null, source: next.source ?? null});
      else closed.push(member.id);
    }
    if (updated.length) {
      const payload = updated.map(row => ({
        id: row.id, name: row.name, category: row.category, address: row.address,
        lat: row.lat, lng: row.lng, confidence: row.confidence, source: row.source,
        release: manifest.release, closed: false, updated_at: new Date().toISOString(),
      }));
      for (let index = 0; index < payload.length; index += batch) {
        const {error} = await db.from('venues').upsert(payload.slice(index, index + batch), {onConflict: 'id'});
        if (error) return {ok: false, reason: 'unavailable'};
      }
    }
    for (let index = 0; index < closed.length; index += batch) {
      const {error} = await db.rpc('mark_closed_venues', {p_ids: closed.slice(index, index + batch)});
      if (error) return {ok: false, reason: 'unavailable'};
    }
    return {ok: true, release: manifest.release, checked: rows.length, updated: updated.length, closed: closed.length};
  } catch {
    return {ok: false, reason: 'unavailable'};
  }
}
