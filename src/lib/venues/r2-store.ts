import 'server-only';
import {S3Client, GetObjectCommand} from '@aws-sdk/client-s3';
import {decodeVenueJson} from './local-store';
import type {VenueStore} from './types';

const MAX_TILE_BYTES = 4 * 1024 * 1024;

export type VenueR2Config = {
  endpoint: string;
  bucket: string;
  credentials: {accessKeyId: string; secretAccessKey: string};
};

export function venueR2ConfigFromEnv(env: NodeJS.ProcessEnv = process.env): VenueR2Config | null {
  const account = env.R2_ACCOUNT_ID, bucket = env.R2_BUCKET;
  const accessKeyId = env.R2_ACCESS_KEY_ID, secretAccessKey = env.R2_SECRET_ACCESS_KEY;
  if (!account || !bucket || !accessKeyId || !secretAccessKey) return null;
  const endpoint = env.R2_ENDPOINT?.trim() || `https://${account}.r2.cloudflarestorage.com`;
  return {endpoint, bucket, credentials: {accessKeyId, secretAccessKey}};
}

/** Private R2 venue area files: read-only GetObject over the venues/ prefix. */
const tileCache = new Map<string, {value: unknown; expires: number}>();
function cacheGet(key: string) {
  const entry = tileCache.get(key);
  if (!entry) return undefined;
  if (entry.expires <= Date.now()) { tileCache.delete(key); return undefined; }
  tileCache.delete(key); tileCache.set(key, entry);
  return entry.value;
}
function cacheSet(key: string, value: unknown) {
  const ttl = key.endsWith('manifest.json') ? 60_000 : 10 * 60_000;
  tileCache.set(key, {value, expires: Date.now() + ttl});
  while (tileCache.size > 200) { const first = tileCache.keys().next().value; if (first === undefined) break; tileCache.delete(first); }
}

const clients = new Map<string, S3Client>();
function clientFor(config: VenueR2Config): S3Client {
  const key = `${config.endpoint}|${config.bucket}|${config.credentials.accessKeyId}`;
  let client = clients.get(key);
  if (!client) {
    client = new S3Client({
      region: 'auto',
      endpoint: config.endpoint,
      forcePathStyle: true,
      credentials: config.credentials,
      maxAttempts: 1,
      followRegionRedirects: false,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      requestHandler: {connectionTimeout: 3000, requestTimeout: 8000, throwOnRequestTimeout: true},
    });
    clients.set(key, client);
  }
  return client;
}

export function createR2VenueStore(config: VenueR2Config): VenueStore {
  const client = clientFor(config);
  const cacheKey = (key: string) => `${config.endpoint}|${config.bucket}|${key}`;
  return {
    async getJson(key: string) {
      if (!key.startsWith('venues/') || key.includes('..')) throw Error('Venue key outside the venues prefix');
      const cached = cacheGet(cacheKey(key));
      if (cached !== undefined) return cached;
      try {
        const response = await client.send(new GetObjectCommand({Bucket: config.bucket, Key: key}));
        if (!response.Body) throw Error('Venue object has no body');
        if (typeof response.ContentLength === 'number' && response.ContentLength > MAX_TILE_BYTES) throw Error('Venue object too large');
        const bytes = await response.Body.transformToByteArray();
        if (bytes.byteLength > MAX_TILE_BYTES) throw Error('Venue object too large');
        const value = await decodeVenueJson(bytes, key);
        cacheSet(cacheKey(key), value);
        return value;
      } catch (error) {
        const status = (error as {$metadata?: {httpStatusCode?: number}}).$metadata?.httpStatusCode;
        if ((error as {name?: string}).name === 'NoSuchKey' || status === 404) { cacheSet(cacheKey(key), null); return null; }
        throw error;
      }
    },
  };
}
