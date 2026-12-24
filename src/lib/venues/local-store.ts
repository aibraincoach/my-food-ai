// Directory-backed venue store for tests and local imports (not used in production).
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import type {VenueStore} from './types';

const gunzipAsync = promisify(gunzip);
const MAX_UNZIPPED_BYTES = 16 * 1024 * 1024;

export async function decodeVenueJson(bytes: Uint8Array, key: string): Promise<unknown> {
  const buffer = Buffer.from(bytes);
  const json = key.endsWith('.gz') ? (await gunzipAsync(buffer, {maxOutputLength: MAX_UNZIPPED_BYTES})).toString('utf8') : buffer.toString('utf8');
  return JSON.parse(json);
}

export function createLocalVenueStore(root: string): VenueStore {
  return {
    async getJson(key: string) {
      try {
        const bytes = await readFile(join(root, key));
        return await decodeVenueJson(bytes, key);
      } catch (error) {
        if ((error as {code?: string}).code === 'ENOENT') return null;
        throw error;
      }
    },
  };
}
