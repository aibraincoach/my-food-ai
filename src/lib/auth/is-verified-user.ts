import type {User} from '@supabase/supabase-js';

/** The app's one rule for a verified person: a non-anonymous account whose
 * email has been confirmed. */
export function isVerifiedUser(user:Pick<User,'is_anonymous'|'email_confirmed_at'>|null|undefined):boolean {
  return Boolean(user && user.is_anonymous===false && user.email_confirmed_at);
}
