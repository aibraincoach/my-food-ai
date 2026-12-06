// Stored camera originals are capped to this long side before upload.
export const ORIGINAL_PHOTO_LONG_SIDE = 4096;
export const MAX_ORIGINAL_PHOTO_PIXELS = ORIGINAL_PHOTO_LONG_SIDE ** 2;
export const MAX_ORIGINAL_PHOTO_BYTES = 20 * 1024 * 1024;

export function mediaTransferDeadlineMs(bytes:number):number {
  return Math.min(120000,Math.max(15000,Math.ceil(bytes/(256*1024))*1000));
}
