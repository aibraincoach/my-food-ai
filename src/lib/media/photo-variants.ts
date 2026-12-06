import 'server-only';
import sharp from 'sharp';
import {createHash} from 'node:crypto';
import {MAX_ORIGINAL_PHOTO_BYTES,MAX_ORIGINAL_PHOTO_PIXELS} from './photo-limits';

import {PHOTO_VARIANT_WIDTHS} from './photo-variant-paths';
export {PHOTO_VARIANT_WIDTHS,photoVariantPath} from './photo-variant-paths';
export const PHOTO_VARIANT_QUALITY = 85;
export type PhotoVariant = {targetWidth: number; width: number; height: number; bytes: Buffer; sha256: string};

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

// Metadata is read with the same original pixel cap and rotated width contract.
export async function photoVariantSourceWidth(original:Uint8Array):Promise<number> {
  const source=await sharp(original,{limitInputPixels:MAX_ORIGINAL_PHOTO_PIXELS,failOn:'error'}).metadata();
  const width=source.orientation&&source.orientation>=5&&source.orientation<=8?source.height:source.width;
  if(!width)throw Error('Photo source dimensions are missing');
  return width;
}
export async function validatePhotoVariant(bytes:Uint8Array,targetWidth:number,sourceWidth:number):Promise<void> {
  const buffer=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(buffer.length<12||buffer.toString('ascii',0,4)!=='RIFF'||buffer.toString('ascii',8,12)!=='WEBP'||buffer.readUInt32LE(4)+8!==buffer.length)throw Error('Existing photo copy is incomplete WebP.');
  const metadata=await sharp(buffer,{limitInputPixels:MAX_ORIGINAL_PHOTO_PIXELS,failOn:'error'}).metadata();
  if(metadata.format!=='webp'||metadata.width!==Math.min(targetWidth,sourceWidth))throw Error('Existing photo copy has the wrong dimensions.');
}
