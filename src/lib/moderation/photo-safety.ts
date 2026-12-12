// A model screening answer is a hold signal, not a legal classification or a
// substitute for known-image matching. Missing or unrecognized answers hold.
export const PHOTO_SAFETY_VALUES = ['none', 'sexual', 'nudity', 'minor_sexual_or_abusive', 'violence', 'unknown'] as const;
export type PhotoSafety = typeof PHOTO_SAFETY_VALUES[number];
export function readPhotoSafety(value: unknown): PhotoSafety {
  return typeof value === 'string' && PHOTO_SAFETY_VALUES.some(answer => answer === value)
    ? value as PhotoSafety : 'unknown';
}
