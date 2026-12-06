// Wiring hint only. The route and the session client's RLS authenticate the
// token; decoding its subject does not verify its signature or expiry.
export function mediaTokenSubject(token: string): string | null {
  try {
    const payload = token.split('.')[1];
    const bytes = Uint8Array.from(atob(payload.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes));
    return typeof claims.sub === 'string' ? claims.sub : null;
  } catch { return null; }
}
