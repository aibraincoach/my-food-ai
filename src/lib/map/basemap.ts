import 'server-only';
import {createReadStream, existsSync, readFileSync, statSync} from 'node:fs';
import {Readable} from 'node:stream';
import path from 'node:path';
import {GetObjectCommand, HeadObjectCommand, S3Client} from '@aws-sdk/client-s3';
import {abortSignals} from '@/lib/cancellation';

// #1261 map data: two Protomaps PMTiles files live in our own R2 under map/,
// named with the Protomaps build date (world-z6-<date>.pmtiles and
// detail-z14-<date>.pmtiles). The browser reads them through one same-origin
// address that passes byte ranges through to R2; no outside map host exists.
// The disposable test stack sets MAP_BASEMAP_DIR to a local directory holding
// the same two files cut for its test data's squares.

export type BasemapLayer = 'world' | 'detail';
export type BasemapObject = {key: string; size: number};
export type BasemapManifest = Record<BasemapLayer, string>;
export type BasemapRange = {start: number; end: number};

const FILE_NAME: Record<BasemapLayer, RegExp> = {
  world: /^world-z6-\d{8}\.pmtiles$/,
  detail: /^detail-z14-\d{8}\.pmtiles$/,
};
const MANIFEST_KEY = 'map/manifest.json';

export function parseBasemapLayer(value: string): BasemapLayer | null {
  return value === 'world' || value === 'detail' ? value : null;
}

/** One single byte range from a Range header. Null means no Range header; 'invalid' means 416. */
export function parseRange(header: string | null, size: number): BasemapRange | null | 'invalid' {
  if (header === null) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || size < 1) return 'invalid';
  const [, from, to] = match;
  if (from === '' && to === '') return 'invalid';
  if (from === '') {
    const suffix = Number(to);
    if (!Number.isSafeInteger(suffix) || suffix < 1) return 'invalid';
    return {start: Math.max(0, size - suffix), end: size - 1};
  }
  const start = Number(from);
  if (!Number.isSafeInteger(start) || start >= size) return 'invalid';
  const end = to === '' ? size - 1 : Math.min(Number(to), size - 1);
  if (!Number.isSafeInteger(end) || end < start) return 'invalid';
  return {start, end};
}

function localDir(): string | null {
  const value = process.env.MAP_BASEMAP_DIR;
  if (!value) return null;
  if (!path.isAbsolute(value)) throw Error('MAP_BASEMAP_DIR must be an absolute path');
  return value;
}

let r2: {client: S3Client; bucket: string} | null = null;
function r2Store() {
  if (r2) return r2;
  const account = process.env.R2_ACCOUNT_ID, bucket = process.env.R2_BUCKET;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID, secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!account || !/^[a-f0-9]{32}$/.test(account) || !bucket || !accessKeyId || !secretAccessKey) throw Error('R2 map storage is not configured');
  const endpoint = process.env.R2_ENDPOINT?.trim() || `https://${account}.r2.cloudflarestorage.com`;
  if (![`${account}.r2.cloudflarestorage.com`, `${account}.eu.r2.cloudflarestorage.com`].includes(new URL(endpoint).hostname)) throw Error('R2 endpoint does not match configured account');
  r2 = {client: new S3Client({region: 'auto', endpoint, forcePathStyle: true, credentials: {accessKeyId, secretAccessKey}, maxAttempts: 1, followRegionRedirects: false, requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED'}), bucket};
  return r2;
}

async function readManifestText(): Promise<string | null> {
  const dir = localDir();
  if (dir) {
    const file = path.join(dir, 'manifest.json');
    return existsSync(file) ? readFileSync(file, 'utf8') : null;
  }
  const {client, bucket} = r2Store();
  try {
    const response = await client.send(new GetObjectCommand({Bucket: bucket, Key: MANIFEST_KEY}), {abortSignal: abortSignals.timeout(8000)});
    return response.Body ? await response.Body.transformToString() : null;
  } catch (error) {
    const status = (error as {$metadata?: {httpStatusCode?: number}}).$metadata?.httpStatusCode;
    if (status === 404 || (error as {name?: string}).name === 'NoSuchKey') return null;
    throw error;
  }
}

let manifestCache: {source: string; value: BasemapManifest} | null = null;
export async function readBasemapManifest(): Promise<BasemapManifest | null> {
  const source = localDir() ?? 'r2';
  if (manifestCache?.source === source) return manifestCache.value;
  const text = await readManifestText();
  if (!text) return null;
  const raw = JSON.parse(text) as Partial<Record<BasemapLayer, unknown>>;
  if (typeof raw.world !== 'string' || typeof raw.detail !== 'string') throw Error('Invalid map manifest');
  if (!FILE_NAME.world.test(raw.world) || !FILE_NAME.detail.test(raw.detail)) throw Error('Invalid map manifest file name');
  const value: BasemapManifest = {world: raw.world, detail: raw.detail};
  manifestCache = {source, value};
  return value;
}

/** Clear the cached manifest (tests). */
export function resetBasemapCache(): void {
  manifestCache = null;
  r2 = null;
}

export async function basemapObject(layer: BasemapLayer): Promise<BasemapObject | null> {
  const manifest = await readBasemapManifest();
  if (!manifest) return null;
  const key = manifest[layer];
  const dir = localDir();
  if (dir) {
    const file = path.join(dir, key);
    if (!existsSync(file)) return null;
    return {key, size: statSync(file).size};
  }
  const {client, bucket} = r2Store();
  try {
    const head = await client.send(new HeadObjectCommand({Bucket: bucket, Key: `map/${key}`}), {abortSignal: abortSignals.timeout(8000)});
    if (!Number.isSafeInteger(head.ContentLength) || head.ContentLength! < 0) throw Error('Invalid map object size');
    return {key, size: head.ContentLength!};
  } catch (error) {
    const status = (error as {$metadata?: {httpStatusCode?: number}}).$metadata?.httpStatusCode;
    if (status === 404 || (error as {name?: string}).name === 'NoSuchKey') return null;
    throw error;
  }
}

/** The requested byte range of the layer's archive, streamed from our storage.
 * The caller may pass the object it already resolved (one HEAD per request,
 * then one GET) so a range read never repeats the HEAD. */
export async function readBasemapRange(layer: BasemapLayer, range: BasemapRange | null, resolved?: BasemapObject): Promise<{object: BasemapObject; body: ReadableStream<Uint8Array>} | null> {
  const object = resolved ?? await basemapObject(layer);
  if (!object) return null;
  const dir = localDir();
  if (dir) {
    const file = path.join(dir, object.key);
    const stream = range
      ? createReadStream(file, {start: range.start, end: range.end})
      : createReadStream(file);
    return {object, body: Readable.toWeb(stream) as ReadableStream<Uint8Array>};
  }
  const {client, bucket} = r2Store();
  const response = await client.send(new GetObjectCommand({
    Bucket: bucket, Key: `map/${object.key}`,
    ...(range ? {Range: `bytes=${range.start}-${range.end}`} : {}),
  }), {abortSignal: abortSignals.timeout(30000)});
  if (!response.Body) throw Error('Map storage returned no body');
  return {object, body: response.Body.transformToWebStream() as ReadableStream<Uint8Array>};
}
