import 'server-only';
import sharp from 'sharp';
import {createHash} from 'node:crypto';
import {MAX_ORIGINAL_PHOTO_BYTES,MAX_ORIGINAL_PHOTO_PIXELS} from './photo-limits';

import {PHOTO_VARIANT_WIDTHS} from './photo-variant-paths';
export {PHOTO_VARIANT_WIDTHS,photoVariantPath} from './photo-variant-paths';
export const PHOTO_VARIANT_QUALITY = 85;
export type PhotoVariant = {targetWidth: number; width: number; height: number; bytes: Buffer; sha256: string};

// Worker and stored public/private readers use exactly one sharp-v2 encoder.
async function renderPhotoVariant(original:Uint8Array,targetWidth:number){
 if(!original.byteLength||original.byteLength>MAX_ORIGINAL_PHOTO_BYTES||original[0]!==255||original[1]!==216||original[2]!==255||!PHOTO_VARIANT_WIDTHS.some(width=>width===targetWidth))throw Error('Invalid photo original or width');
 const input=Buffer.from(original.buffer,original.byteOffset,original.byteLength);
 const output=await sharp(input,{limitInputPixels:MAX_ORIGINAL_PHOTO_PIXELS,failOn:'error'})
  .timeout({seconds:3}).rotate().resize({width:targetWidth,withoutEnlargement:true})
  .toColourspace('srgb').webp({quality:PHOTO_VARIANT_QUALITY,effort:4}).toBuffer({resolveWithObject:true});
 if(output.data.length>MAX_ORIGINAL_PHOTO_BYTES)throw Error('Photo derivative exceeds its byte bound');
 return output;
}
export async function encodePhotoVariant(original:Uint8Array,targetWidth:number):Promise<Buffer>{
 return(await renderPhotoVariant(original,targetWidth)).data;
}
export async function buildPhotoVariants(original:Uint8Array):Promise<PhotoVariant[]>{
 const variants:PhotoVariant[]=[];
 for(const targetWidth of PHOTO_VARIANT_WIDTHS){
  const {data,info}=await renderPhotoVariant(original,targetWidth);
  variants.push({targetWidth,width:info.width,height:info.height,bytes:data,sha256:createHash('sha256').update(data).digest('hex')});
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
