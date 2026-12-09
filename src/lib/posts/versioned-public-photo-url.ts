// SQL projections and cached feed snapshots may carry the previous URL spelling.
// This changes only the address version; the reader still checks current public
// visibility, deletion and the exact secret on every uncached request.
export function versionedPublicPhotoUrl(url:string):string{
 return url.replace(/^(\/p\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}_[0-9a-f]{32})_(640|1080)\.webp$/i,'$1_v2_$2.webp');
}
