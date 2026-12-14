import type {User} from '@supabase/supabase-js';

/** A confirmed account: not anonymous, and its email confirmed. Not the same as
 * verified-user.ts, which is any signed-in identity the middleware checked
 * (anonymous included).
 */
export function isConfirmedAccount(user:Pick<User,'is_anonymous'|'email_confirmed_at'>|null|undefined):boolean {
  return Boolean(user && user.is_anonymous===false && user.email_confirmed_at);
}
