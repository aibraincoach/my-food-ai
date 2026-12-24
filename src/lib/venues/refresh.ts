// #1592 / #1225 Step B: refresh venues to a newer Overture release.
// Ids are kept; venues absent from the new release are marked closed, never deleted.
import type {SupabaseClient} from '@supabase/supabase-js';
import {encodeGeohash} from './geohash';
import {readManifest, tileKey, validVenuePoint} from './lookup';
import {VENUE_CONFIDENCE_MIN, type VenueRecord, type VenueStore} from './types';

export type VenueRefreshResult =
  | {ok: true; release: string; checked: number; updated: number; closed: number}
  | {ok: false; reason: 'no_manifest' | 'unavailable'};

type StoredVenue = {id: string; lat: number; lng: number};

export async function refreshVenues(db: SupabaseClient, store: VenueStore, options: {batch?: number} = {}): Promise<VenueRefreshResult> {
  let manifest;
  try { manifest = await readManifest(store); } catch { return {ok: false, reason: 'unavailable'}; }
  if (!manifest) return {ok: false, reason: 'no_manifest'};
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
    const tiles = new Map<string, StoredVenue[]>();
    for (const row of rows) {
      const tile = encodeGeohash(row.lat, row.lng, manifest.tile_precision);
      if (!tiles.has(tile)) tiles.set(tile, []);
      tiles.get(tile)!.push(row);
    }
    const updated: VenueRecord[] = [];
    const closed: string[] = [];
    for (const [tile, members] of tiles) {
      const value = await store.getJson(tileKey(manifest.release, tile));
      const byId = new Map<string, VenueRecord>();
      if (Array.isArray(value)) {
        for (const row of value as VenueRecord[]) {
          if (row && typeof row.id === 'string' && row.confidence >= minimum) byId.set(row.id, row);
        }
      }
      for (const member of members) {
        const next = byId.get(member.id);
        if (next) updated.push({...next, name: next.name, category: next.category ?? null, address: next.address ?? null, source: next.source ?? null});
        else closed.push(member.id);
      }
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
