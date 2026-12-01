import {mediaPathAllowed} from './store/types';
export const PHOTO_VARIANT_WIDTHS = [320, 640, 1080, 1200, 1600] as const;
// A recipe change requires a new version: these object names are immutable.
export function photoVariantPath(original: string, width: number): string {
  if (!PHOTO_VARIANT_WIDTHS.some(value => value === width) || !mediaPathAllowed({kind: 'service'}, original) || !original.endsWith('.jpg')) throw Error('Invalid photo derivative key');
  return original.slice(0, -4) + `.sharp-v2-${width}.webp`;
}
