// Directory-backed venue store for tests and local imports (not used in production).
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import type {VenueStore} from './types';

export function decodeVenueJson(bytes: Uint8Array, key: string): unknown {
  const buffer = Buffer.from(bytes);
  const json = key.endsWith('.gz') ? gunzipSync(buffer).toString('utf8') : buffer.toString('utf8');
  return JSON.parse(json);
}

export function createLocalVenueStore(root: string): VenueStore {
  return {
    async getJson(key: string) {
      try {
        const bytes = await readFile(join(root, key));
        return decodeVenueJson(bytes, key);
      } catch (error) {
        if ((error as {code?: string}).code === 'ENOENT') return null;
        throw error;
      }
    },
  };
}
