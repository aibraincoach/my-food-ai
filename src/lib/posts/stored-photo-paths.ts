export const STORED_PHOTO_WIDTHS = [320, 640, 1040, 1080, 1200, 1560, 1600] as const;
// These names describe the existing sharp settings. A future encoding change
// must use a new version; existing immutable response URLs keep their bytes.
export function storedPhotoPath(original: string, width: number): string {
  if (!STORED_PHOTO_WIDTHS.some(value => value === width) || !/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+[.]jpg$/.test(original)) throw Error('Invalid photo copy path');
  return original.replace(/\.jpg$/, `.sharp-v1-${width}.webp`);
}
export function storedPhotoPaths(original: string): string[] {
  return STORED_PHOTO_WIDTHS.map(width => storedPhotoPath(original, width));
}
