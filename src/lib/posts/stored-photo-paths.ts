export const STORED_PHOTO_WIDTHS = [320, 640, 1080, 1200, 1600] as const;
// Immutable names bind this shared public/private encoding and width set.
export function storedPhotoPath(original: string, width: number): string {
  if (!STORED_PHOTO_WIDTHS.some(value => value === width) || !/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+[.]jpg$/.test(original)) throw Error('Invalid photo copy path');
  return original.replace(/\.jpg$/, `.sharp-v2-${width}.webp`);
}
export function storedPhotoPaths(original: string): string[] {
  return STORED_PHOTO_WIDTHS.map(width => storedPhotoPath(original, width));
}
// Cleanup only: old immutable objects may still exist on a removed meal.
// No reader creates or serves the retired encoding names.
export function removedPhotoPaths(original: string): string[] {
  const current = storedPhotoPaths(original);
  return [...current, ...[320, 640, 1040, 1080, 1200, 1560, 1600].map(width => original.replace(/\.jpg$/, `.sharp-v1-${width}.webp`))];
}
