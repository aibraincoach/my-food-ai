export function encodeMediaCursor(value: object): string {
  return btoa(Array.from(new TextEncoder().encode(JSON.stringify(value)), byte => String.fromCharCode(byte)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function decodeMediaCursor(value: string): Record<string, unknown> {
  if (value.length > 8192) throw Error('Media cursor exceeds its byte bound');
  const json = new TextDecoder().decode(Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0)));
  const parsed = JSON.parse(json);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('Invalid media cursor');
  return parsed;
}
