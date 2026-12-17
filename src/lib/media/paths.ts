/** Reservation signing and publish mirroring share the same directory. */
export function photoUploadDirectory(userId:string,postId:string,generation?:string|null):string {
 return `${userId}/${postId}`+(generation?`/photos/${generation}`:'');
}

export function isOwnedPhotoPath(path: unknown, userId: string, postId: string): path is string {
  const prefix = `${userId}/${postId}/`;
  return typeof path === "string" && path.startsWith(prefix)
    && /^(?:photos\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/)?(0|[1-9][0-9]*)\.jpg$/.test(path.slice(prefix.length));
}

export function isOwnedGeneratedCardPath(path: unknown, userId: string, postId: string): path is string {
  const prefix = `${userId}/${postId}/cards/`;
  return typeof path === "string" && path.startsWith(prefix)
    && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/card\.png$/.test(path.slice(prefix.length));
}

/** Share-card pictures are derived, immutable per meal/language/fingerprint. */
export function shareCardImageDirectory(userId: string, postId: string): string {
  return `${userId}/${postId}/cards/share`;
}

export function shareCardImagePath(userId: string, postId: string, locale: string, fingerprint: string): string {
  return `${shareCardImageDirectory(userId, postId)}/${locale}/${fingerprint}/card.png`;
}

export function isOwnedShareCardImagePath(path: unknown, userId: string, postId: string): path is string {
  const prefix = `${shareCardImageDirectory(userId, postId)}/`;
  return typeof path === "string" && path.startsWith(prefix)
    && /^(?:en|ja)\/[a-f0-9]{32}\/card\.png$/.test(path.slice(prefix.length));
}
