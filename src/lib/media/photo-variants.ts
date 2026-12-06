import 'server-only';
import sharp from 'sharp';
import {createHash} from 'node:crypto';
import {mediaPathAllowed} from './store/types';
import {MAX_ORIGINAL_PHOTO_BYTES,MAX_ORIGINAL_PHOTO_PIXELS} from './photo-limits';

export const PHOTO_VARIANT_WIDTHS = [320, 640, 1600] as const;
export const PHOTO_VARIANT_QUALITY = 85;
export type PhotoVariant = {targetWidth: number; width: number; height: number; bytes: Buffer; sha256: string};

// A recipe change requires a new version: these object names are immutable.
export function photoVariantPath(original: string, width: number): string {
  if (!PHOTO_VARIANT_WIDTHS.some(value => value === width) || !mediaPathAllowed({kind: 'service'}, original) || !original.endsWith('.jpg')) throw Error('Invalid photo derivative key');
  return original.slice(0, -4) + `.sharp-v2-${width}.webp`;
}

export async function buildPhotoVariants(original: Uint8Array): Promise<PhotoVariant[]> {
  if (!original.byteLength || original.byteLength > MAX_ORIGINAL_PHOTO_BYTES || original[0] !== 255 || original[1] !== 216 || original[2] !== 255) throw Error('Invalid photo original');
  const input = Buffer.from(original.buffer, original.byteOffset, original.byteLength);
  const variants: PhotoVariant[] = [];
  // Sequential transforms keep only one decoder active. Width is horizontal
  // after rotation, including portrait photos; it is never a long-side cap.
  for (const targetWidth of PHOTO_VARIANT_WIDTHS) {
    const {data, info} = await sharp(input, {limitInputPixels: MAX_ORIGINAL_PHOTO_PIXELS, failOn: 'error'})
      .timeout({seconds: 3}).rotate().resize({width: targetWidth, withoutEnlargement: true})
      .toColourspace('srgb').webp({quality: PHOTO_VARIANT_QUALITY, effort: 4}).toBuffer({resolveWithObject: true});
    variants.push({targetWidth, width: info.width, height: info.height, bytes: data, sha256: createHash('sha256').update(data).digest('hex')});
  }
  return variants;
}
