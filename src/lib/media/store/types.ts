// Storage never decides who may view a shared meal. The route must first check
// audience/secret/deletion; service access is an explicit, separate principal.
export type MediaPrincipal = {kind: 'user'; userId: string} | {kind: 'service'};
export type MediaFailureKind = 'missing' | 'exists' | 'denied' | 'failed';
export class MediaFailure extends Error {
  readonly statusCode?: string;
  constructor(readonly kind: MediaFailureKind, message: string, options?: {statusCode?: string; cause?: unknown}) {
    super(message, {cause: options?.cause});
    this.name = 'MediaFailure';
    this.statusCode = options?.statusCode;
  }
}
/** A read failure as an HTTP status: only a missing or forbidden object is
 * 404; anything else (a timeout, a store outage) is 503, so a transient error
 * is never cached as a missing image. */
export function mediaReadFailureStatus(error: MediaFailure): 404 | 503 {
  return error.kind === 'missing' || error.kind === 'denied' ? 404 : 503;
}
export type MediaResult<T> = {data: T; error: null} | {data: null; error: MediaFailure};
export type MediaWrite = {contentType: string; upsert: boolean; cacheControl?: string};
export type MediaEntry = {name: string; directory: boolean};
export type MediaPage = {entries: MediaEntry[]; nextCursor: string | null};
export type SignedMediaEntry = {path: string | null; signedUrl: string | null; error: string | null; failureKind?: MediaFailureKind};
export interface MediaStore {
  readonly principal: MediaPrincipal;
  get(path: string, options: {maxBytes: number; signal: AbortSignal}): Promise<MediaResult<Response>>;
  download(path: string, options?: {signal?: AbortSignal; maxBytes?: number}): Promise<MediaResult<Blob>>;
  put(path: string, body: Blob | ArrayBuffer | Uint8Array, options: MediaWrite): Promise<MediaResult<{path: string}>>;
  copy(source: string, destination: string): Promise<MediaResult<{path: string}>>;
  remove(paths: string[]): Promise<MediaResult<null>>;
  signGet(path: string, expiresIn: number): Promise<MediaResult<{signedUrl: string}>>;
  signGetMany(paths: string[], expiresIn: number): Promise<MediaResult<SignedMediaEntry[]>>;
  signPut(path: string, options: {upsert: boolean; contentType?: string; expiresIn?: number}): Promise<MediaResult<{signedUrl: string; token: string; path: string; headers?: Readonly<Record<string,string>>}>>;
  list(directory: string, options: {limit: number; cursor?: string}): Promise<MediaResult<MediaPage>>;
}
export type MediaObjects = Omit<MediaStore, 'get'>;

export function mediaPathAllowed(principal: MediaPrincipal, path: string): boolean {
  const parts = path.split('/');
  try {
    return parts.length > 1 && decodeURIComponent(parts[0]) !== 'db-backups' && parts.every(part => {
      const decoded = decodeURIComponent(part);
      return decoded !== '' && decoded !== '.' && decoded !== '..' && !/[/\\\x00-\x1f\x7f]/.test(decoded);
    }) && (principal.kind === 'service' || parts[0] === principal.userId);
  } catch { return false; }
}

// Storage SDK cacheControl is a decimal max-age in seconds, not a header.
export function validMediaCacheControl(value: string | undefined): boolean {
  return value === undefined || (/^\d+$/.test(value) && Number.isSafeInteger(Number(value)));
}

export const MAX_MEDIA_REMOVE_BATCH = 1000;
export function validMediaLifetime(seconds: number): boolean {
  return Number.isInteger(seconds) && seconds >= 1 && seconds <= 7200;
}
