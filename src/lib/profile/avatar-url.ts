const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const AVATAR_VARIANTS = [384, 96] as const;
export type AvatarVariant = (typeof AVATAR_VARIANTS)[number] | 256;
export const AVATAR_STORED_VARIANTS = [...AVATAR_VARIANTS, 256] as const;
export function storedAvatarVariant(requested:AvatarVariant,largePx:unknown,mediaId:string,certifiedMediaId:unknown):AvatarVariant {
  return requested===96?96:largePx===384&&certifiedMediaId===mediaId?384:256;
}

export function avatarVariantFile(variant: AvatarVariant) {
  return `${variant}.webp`;
}

export function parseAvatarVariant(file: string): AvatarVariant | null {
  if (file === '384.webp') return 384;
  if (file === '256.webp') return 256;
  if (file === '96.webp') return 96;
  return null;
}

export function avatarStoragePath(userId: string, mediaId: string, variant: AvatarVariant) {
  return `${userId}/avatar/${mediaId}/${variant}.webp`;
}

export function avatarStoragePrefix(userId: string, mediaId: string) {
  return `${userId}/avatar/${mediaId}`;
}

export function avatarMediaUrl(userId: string, mediaId: string, variant: AvatarVariant) {
  if (!UUID.test(userId) || !UUID.test(mediaId)) return null;
  return `/api/media/avatar/${userId}/${mediaId}/${avatarVariantFile(variant)}`;
}

export function avatarPathAllowed(path: string, userId: string, mediaId: string) {
  const prefix = `${userId}/avatar/${mediaId}/`;
  if (!path.startsWith(prefix) || path.includes('..')) return false;
  return parseAvatarVariant(path.slice(prefix.length)) !== null;
}

export function pickAvatarVariant(displayPx: number): AvatarVariant {
  return displayPx >= 84 ? 384 : 96;
}
