export const SHARE_CARD_FILENAME = 'nutrition-card.png';

/** A picture file carries no link, so sharing it never drops a link. */
export function canShareCardFile(file: File, platform: Partial<Pick<Navigator, 'share' | 'canShare'>>): boolean {
  try {
    return typeof platform.share === 'function' && platform.canShare?.({files: [file]}) === true;
  } catch {
    return false;
  }
}

export async function nativeShareCardFile(file: File, platform: Pick<Navigator, 'share'>): Promise<'shared' | 'cancelled'> {
  try {
    await platform.share({files: [file]});
    return 'shared';
  } catch (error) {
    if (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') return 'cancelled';
    throw error;
  }
}

export function saveCardFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name || SHARE_CARD_FILENAME;
  document.body?.appendChild(link);
  link.click();
  link.remove?.();
  // The browser claims the blob asynchronously; revoking at once can cancel the download.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
