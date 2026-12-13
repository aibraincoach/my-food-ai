import 'server-only';
import {createHash} from 'node:crypto';

export type ScreenedPhotoIdentity = {generation: string; sha256: string};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;

/** Hash the original buffer handed to the model, never a later path read. */
export function photoInputDigest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Own the checked buffer before asynchronous encoding can yield. Callers must
 * use this returned buffer itself, rather than fetch the mutable path again. */
export function screenedPhotoSource(bytes: Uint8Array, expected: ScreenedPhotoIdentity): Buffer {
  if (!UUID.test(expected.generation) || !SHA256.test(expected.sha256)) {
    throw Error('Photo screening identity is missing or invalid');
  }
  const source = Buffer.from(bytes);
  if (photoInputDigest(source) !== expected.sha256) throw Error('Photo differs from screened bytes');
  return source;
}
