// Browser-safe shape checks for the current read store. URL authorization stays
// on the server; these helpers only control optional cache lifetime/warming.
export function isSignedMediaUrl(value: string): boolean {
  return value.includes('/storage/v1/object/sign/');
}
export function isOwnedSignedFeedUrl(url: URL, owner: string): boolean {
  return url.pathname.includes(`/storage/v1/object/sign/media/${owner}/`) && url.pathname.endsWith('.feed.jpg');
}
